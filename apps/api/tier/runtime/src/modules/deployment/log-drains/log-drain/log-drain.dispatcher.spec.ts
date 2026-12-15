import { Effect, Queue, Stream } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { LogDrainDispatcher } from './log-drain.dispatcher'
import {
    LogDrainNotFoundError,
    normalizeLogDrainFilter,
} from './log-drain.rules'

import type {
    LogDrainDeliveryCreateInput,
    LogDrainDeliveryPatch,
    LogDrainStoreShape,
} from './log-drain.repository'
import type {
    LogDrainDestination,
    LogDrainRecord,
    LogDrainSenderResult,
} from './log-drain.types'

const drain = (
    overrides: Partial<LogDrainDestination> = {}
): LogDrainDestination => ({
    id: 'drain-a',
    name: 'Drain A',
    kind: 'webhook',
    url: 'https://logs.example.com/ingest',
    enabled: true,
    headers: null,
    token: 'token-value',
    filters: normalizeLogDrainFilter(null),
    batchSize: 1,
    flushIntervalMs: 1000,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    ...overrides,
})

const record = (id = 'line-1'): LogDrainRecord => ({
    id,
    deploymentId: 'deployment-1',
    serviceId: 'service-1',
    projectId: 'project-1',
    serviceName: 'api',
    environment: 'production',
    level: 'info',
    message: 'line',
    phase: null,
    step: null,
    stage: null,
    timestamp: new Date('2026-01-01T00:00:00.000Z'),
})

class FakeStore implements LogDrainStoreShape {
    readonly deliveries: {
        id: string
        status: string
        attempts: number
        statusCode: number | null
        error: string | null
        batchSize: number
    }[] = []
    listError: Error | null = null
    private next = 0
    listCalls = 0

    constructor(public drains: LogDrainDestination[] = []) {}

    list(): Promise<LogDrainDestination[]> {
        this.listCalls += 1
        return this.listError === null
            ? Promise.resolve(this.drains)
            : Promise.reject(this.listError)
    }

    findById(id: string): Promise<LogDrainDestination | null> {
        return Promise.resolve(
            this.drains.find((candidate) => candidate.id === id) ?? null
        )
    }

    insertDelivery(input: LogDrainDeliveryCreateInput): Promise<{
        id: string
        drainId: string
        status: LogDrainDeliveryCreateInput['status']
        batchSize: number
        attempts: number
        statusCode: number | null
        error: string | null
        firstAttemptAt: Date
        lastAttemptAt: Date
        deliveredAt: Date | null
        createdAt: Date
    }> {
        this.next += 1
        const id = `delivery-${String(this.next)}`
        const row = {
            id,
            drainId: input.drainId,
            status: input.status,
            batchSize: input.batchSize,
            attempts: input.attempts,
            statusCode: input.statusCode,
            error: input.error,
            firstAttemptAt: input.firstAttemptAt,
            lastAttemptAt: input.lastAttemptAt,
            deliveredAt: input.deliveredAt,
            createdAt: input.firstAttemptAt,
        }
        this.deliveries.push(row)
        return Promise.resolve(row)
    }

    updateDelivery(id: string, patch: LogDrainDeliveryPatch): Promise<void> {
        const row = this.deliveries.find((delivery) => delivery.id === id)
        if (row === undefined) return Promise.reject(new Error('missing'))
        if (patch.status !== undefined) row.status = patch.status
        if (patch.attempts !== undefined) row.attempts = patch.attempts
        if (patch.statusCode !== undefined) row.statusCode = patch.statusCode
        if (patch.error !== undefined) row.error = patch.error
        return Promise.resolve()
    }
}

const result = (
    delivered: boolean,
    statusCode: number | null = delivered ? 200 : 500
): LogDrainSenderResult => ({
    delivered,
    statusCode,
    error: delivered ? null : `HTTP ${String(statusCode)}`,
})

describe('LogDrainDispatcher', () => {
    it('retries with exponential backoff and then delivers', async () => {
        const store = new FakeStore([drain()])
        const outcomes = [result(false), result(false), result(true)]
        const send = vi.fn(() => Promise.resolve(outcomes.shift()!))
        const delays: number[] = []
        let clock = 1_000
        const dispatcher = new LogDrainDispatcher(store, {
            sender: { send },
            now: () => clock,
            sleep: (ms) => {
                delays.push(ms)
                clock += ms
                return Promise.resolve()
            },
            maxAttempts: 3,
            backoffBaseMs: 100,
            backoffMaxMs: 1_000,
            warn: () => undefined,
        })
        dispatcher.record(record())
        await dispatcher.flushNow()

        expect(send).toHaveBeenCalledTimes(3)
        expect(delays).toEqual([100, 200])
        expect(store.deliveries).toHaveLength(1)
        expect(store.deliveries[0]).toMatchObject({
            status: 'delivered',
            attempts: 3,
            statusCode: 200,
        })
    })

    it('dead-letters a batch after the attempt cap and does not throw', async () => {
        const store = new FakeStore([drain()])
        const send = vi.fn(() => Promise.resolve(result(false)))
        const warn = vi.fn()
        const dispatcher = new LogDrainDispatcher(store, {
            sender: { send },
            now: () => 1_000,
            sleep: () => Promise.resolve(),
            maxAttempts: 3,
            backoffBaseMs: 100,
            warn,
        })
        dispatcher.record(record())
        await dispatcher.flushNow()

        expect(store.deliveries[0]).toMatchObject({
            status: 'dead-letter',
            attempts: 3,
            statusCode: 500,
        })
        expect(warn).toHaveBeenCalledWith(
            expect.stringContaining('dead-lettered 1 line(s)')
        )
    })

    it('never lets a full queue or an unreadable store throw into the log write', async () => {
        const store = new FakeStore([])
        store.listError = new Error('database unavailable')
        const dispatcher = new LogDrainDispatcher(store, {
            sender: { send: vi.fn() },
            maxQueueSize: 2,
            warn: () => undefined,
        })
        expect(() => {
            dispatcher.record(record('1'))
            dispatcher.record(record('2'))
            dispatcher.record(record('3'))
        }).not.toThrow()
        await expect(dispatcher.flushNow()).resolves.toMatchObject({
            batches: 0,
            queue: { capacity: 2, dropped: 1 },
        })
        expect(dispatcher.snapshot()).toMatchObject({
            capacity: 2,
            dropped: 1,
        })
    })

    it('forces a partial batch on manual flush and returns an honest summary', async () => {
        const store = new FakeStore([
            drain({ batchSize: 10, flushIntervalMs: 60_000 }),
        ])
        const send = vi.fn(() => Promise.resolve(result(true, 202)))
        const dispatcher = new LogDrainDispatcher(store, {
            sender: { send },
            now: () => 5_000,
            warn: () => undefined,
        })
        dispatcher.record(record())
        expect(dispatcher.snapshot().depth).toBe(1)

        const summary = await dispatcher.flushNow()

        expect(send).toHaveBeenCalledTimes(1)
        expect(summary).toEqual({
            batches: 1,
            queue: { depth: 0, capacity: 5_000, dropped: 0 },
            at: new Date(5_000).toISOString(),
        })
        expect(store.deliveries[0]).toMatchObject({
            status: 'delivered',
            attempts: 1,
            statusCode: 202,
        })
    })

    it('records a failed receiver as dead-letter with a redacted bounded error', async () => {
        const target =
            'https://logs.example.com/ingest/private?api_key=query-secret-123'
        const ownToken = 'drain-token-secret-456'
        const ownHeader = 'header-secret-789'
        const store = new FakeStore([
            drain({
                url: target,
                token: ownToken,
                headers: { 'X-Scope-OrgID': ownHeader },
                batchSize: 1,
                flushIntervalMs: 1_000,
            }),
        ])
        const send = vi.fn(() =>
            Promise.resolve({
                delivered: false,
                statusCode: 401,
                error: `rejected ${target} host logs.example.com path /ingest/private query api_key=query-secret-123 token ${ownToken} header ${ownHeader} ${'x'.repeat(500)}`,
            })
        )
        const dispatcher = new LogDrainDispatcher(store, {
            sender: { send },
            now: () => 1_000,
            sleep: () => Promise.resolve(),
            maxAttempts: 1,
            warn: () => undefined,
        })
        dispatcher.record(record())
        const summary = await dispatcher.flushNow()

        expect(summary.batches).toBe(1)
        expect(store.deliveries).toHaveLength(1)
        const row = store.deliveries[0]!
        expect(row).toMatchObject({
            status: 'dead-letter',
            attempts: 1,
            statusCode: 401,
        })
        expect(row.status).not.toBe('delivered')
        expect(row.error).not.toBeNull()
        expect(row.error).not.toContain('logs.example.com')
        expect(row.error).not.toContain('/ingest/private')
        expect(row.error).not.toContain('query-secret-123')
        expect(row.error).not.toContain(ownToken)
        expect(row.error).not.toContain(ownHeader)
        expect(row.error!.length).toBeLessThanOrEqual(301)
    })

    it('records a failed live test as failed with a redacted error', async () => {
        const ownToken = 'drain-token-test-321'
        const store = new FakeStore([
            drain({
                url: 'https://logs.example.com/hook?secret=query-test',
                token: ownToken,
            }),
        ])
        const send = vi.fn(() =>
            Promise.resolve({
                delivered: false,
                statusCode: 500,
                error: `failed at https://logs.example.com/hook?secret=query-test with ${ownToken}`,
            })
        )
        const dispatcher = new LogDrainDispatcher(store, {
            sender: { send },
            now: () => 1_000,
            warn: () => undefined,
        })

        const test = await dispatcher.sendTest('drain-a')

        expect(test.delivered).toBe(false)
        expect(test.error).not.toContain('logs.example.com')
        expect(test.error).not.toContain('query-test')
        expect(test.error).not.toContain(ownToken)
        expect(store.deliveries[0]).toMatchObject({
            status: 'failed',
            attempts: 1,
            statusCode: 500,
        })
        expect(store.deliveries[0]?.error).not.toContain('logs.example.com')
    })

    it('flushes on a tick from the injected schedule, not a timer', async () => {
        const store = new FakeStore([drain()])
        let resolveSent!: () => void
        const sent = new Promise<void>((resolve) => {
            resolveSent = resolve
        })
        const send = vi.fn(() => {
            resolveSent()
            return Promise.resolve(result(true))
        })
        const dispatcher = new LogDrainDispatcher(store, {
            sender: { send },
            ticks: Stream.make(0),
            now: () => 1_000,
            sleep: () => Promise.resolve(),
            warn: () => undefined,
        })

        dispatcher.record(record())
        dispatcher.onModuleInit()
        await sent
        await dispatcher.onModuleDestroy()

        expect(send).toHaveBeenCalledTimes(1)
        expect(store.deliveries[0]).toMatchObject({ status: 'delivered' })
    })

    it('interrupts the tick stream on destroy and flushes what is still queued', async () => {
        const store = new FakeStore([drain()])
        let resolveSent!: () => void
        const sent = new Promise<void>((resolve) => {
            resolveSent = resolve
        })
        const queue = Effect.runSync(Queue.unbounded<number>())
        const send = vi.fn(() => {
            resolveSent()
            return Promise.resolve(result(true))
        })
        const dispatcher = new LogDrainDispatcher(store, {
            sender: { send },
            ticks: Stream.fromQueue(queue),
            now: () => 1_000,
            sleep: () => Promise.resolve(),
            warn: () => undefined,
        })

        dispatcher.onModuleInit()
        dispatcher.record(record())
        Effect.runSync(Queue.offer(queue, 0))
        await sent

        dispatcher.record(record('line-after-destroy'))
        await dispatcher.onModuleDestroy()
        // The fiber is gone, so a tick published afterwards cannot start a pass.
        Effect.runSync(Queue.offer(queue, 1))
        await Promise.resolve()

        expect(send).toHaveBeenCalledTimes(2)
        expect(store.deliveries).toHaveLength(2)
    })

    it('sends a synthetic line for a test and records the attempt', async () => {
        const store = new FakeStore([drain()])
        const send = vi.fn(() => Promise.resolve(result(true, 204)))
        const dispatcher = new LogDrainDispatcher(store, {
            sender: { send },
            now: () => 1_000,
            warn: () => undefined,
        })
        const test = await dispatcher.sendTest('drain-a')
        expect(test).toMatchObject({
            delivered: true,
            statusCode: 204,
            error: null,
        })
        expect(send).toHaveBeenCalledTimes(1)
        expect(store.deliveries[0]).toMatchObject({
            status: 'delivered',
            batchSize: 1,
            attempts: 1,
        })
    })

    it('refuses a test for an unknown drain', async () => {
        const dispatcher = new LogDrainDispatcher(new FakeStore([]), {
            sender: { send: vi.fn() },
            warn: () => undefined,
        })
        await expect(dispatcher.sendTest('missing')).rejects.toBeInstanceOf(
            LogDrainNotFoundError
        )
    })
})
