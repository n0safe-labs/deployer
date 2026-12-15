import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import {
    decodeLogDrainDeliveryCursor,
    encodeLogDrainDeliveryCursor,
    normalizeLogDrainFilter,
} from './log-drain.rules'
import { LogDrainService } from './log-drain.service'

import type { LogDrainDispatcherShape } from './log-drain.dispatcher'
import type { LogDrainRepository } from './log-drain.repository'
import type {
    LogDrainDeliveryRecord,
    LogDrainDestination,
} from './log-drain.types'

const DRAIN_ID = '11111111-1111-4111-8111-111111111111'

const destination = (
    overrides: Partial<LogDrainDestination> = {}
): LogDrainDestination => ({
    id: DRAIN_ID,
    name: 'Production logs',
    kind: 'webhook',
    url: 'https://logs.example.com/ingest',
    enabled: true,
    headers: { 'X-Scope-OrgID': 'tenant' },
    token: 'secret-token',
    filters: normalizeLogDrainFilter(null),
    batchSize: 100,
    flushIntervalMs: 5_000,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    ...overrides,
})

const delivery = (
    id: string,
    overrides: Partial<LogDrainDeliveryRecord> = {}
): LogDrainDeliveryRecord => ({
    id,
    drainId: DRAIN_ID,
    status: 'dead-letter',
    batchSize: 2,
    attempts: 4,
    statusCode: 500,
    error: 'HTTP 500: ***',
    firstAttemptAt: new Date('2026-01-01T00:00:00.000Z'),
    lastAttemptAt: new Date('2026-01-01T00:00:10.000Z'),
    deliveredAt: null,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    ...overrides,
})

function setup() {
    let row = destination()
    const deliveries: LogDrainDeliveryRecord[] = []
    const store = {
        list: vi.fn(() => Promise.resolve([row])),
        findById: vi.fn((id: string) =>
            Promise.resolve(id === row.id ? row : null)
        ),
        create: vi.fn(),
        update: vi.fn(
            (
                _id: string,
                input: {
                    headers?: Readonly<Record<string, string>> | null
                    token?: string | null
                }
            ) => {
                row = {
                    ...row,
                    ...(input.headers === undefined
                        ? {}
                        : { headers: input.headers }),
                    ...(input.token === undefined
                        ? {}
                        : { token: input.token }),
                }
                return Promise.resolve(row)
            }
        ),
        remove: vi.fn(() => Promise.resolve(true)),
        latestDeliveryByDrain: vi.fn(() =>
            Promise.resolve(new Map<string, LogDrainDeliveryRecord>())
        ),
        listDeliveries: vi.fn(
            (input: {
                limit?: number
                cursor?: { createdAt: Date; id: string }
            }) =>
                Promise.resolve(
                    deliveries
                        .filter((item) =>
                            input.cursor === undefined
                                ? true
                                : item.createdAt.getTime() <
                                      input.cursor.createdAt.getTime() ||
                                  (item.createdAt.getTime() ===
                                      input.cursor.createdAt.getTime() &&
                                      item.id < input.cursor.id)
                        )
                        .slice(0, input.limit ?? 50)
                )
        ),
    }
    const dispatcher: LogDrainDispatcherShape = {
        record: vi.fn(),
        snapshot: vi.fn(() => ({ depth: 3, capacity: 5_000, dropped: 1 })),
        refresh: vi.fn(),
        flushNow: vi.fn(() =>
            Promise.resolve({
                batches: 2,
                queue: { depth: 0, capacity: 5_000, dropped: 1 },
                at: '2026-01-01T00:00:20.000Z',
            })
        ),
        sendTest: vi.fn(),
    }
    const service = new LogDrainService.live(
        store as unknown as LogDrainRepository,
        dispatcher
    )
    return { service, store, dispatcher, deliveries }
}

describe('LogDrainService', () => {
    it('clears headers and token with null and reports empty headerNames/tokenConfigured', async () => {
        const { service, store } = setup()

        const updated = await Effect.runPromise(
            service.update(DRAIN_ID, { headers: null, token: null })
        )

        expect(store.update).toHaveBeenCalledWith(
            DRAIN_ID,
            expect.objectContaining({ headers: null, token: null })
        )
        expect(updated.headerNames).toEqual([])
        expect(updated.tokenConfigured).toBe(false)
    })

    it('paginates the delivery ledger with the opaque cursor', async () => {
        const { service, deliveries } = setup()
        const first = delivery('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', {
            createdAt: new Date('2026-01-01T00:00:03.000Z'),
        })
        const second = delivery('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', {
            createdAt: new Date('2026-01-01T00:00:02.000Z'),
        })
        const third = delivery('cccccccc-cccc-4ccc-8ccc-cccccccccccc', {
            createdAt: new Date('2026-01-01T00:00:01.000Z'),
        })
        deliveries.push(first, second, third)

        const pageOne = await Effect.runPromise(
            service.deliveries({ limit: 2 })
        )
        expect(pageOne.deliveries.map((item) => item.id)).toEqual([
            first.id,
            second.id,
        ])
        expect(pageOne.nextCursor).not.toBeNull()
        expect(decodeLogDrainDeliveryCursor(pageOne.nextCursor!)).toEqual({
            createdAt: second.createdAt,
            id: second.id,
        })

        const pageTwo = await Effect.runPromise(
            service.deliveries({ limit: 2, cursor: pageOne.nextCursor! })
        )
        expect(pageTwo.deliveries.map((item) => item.id)).toEqual([third.id])
        expect(pageTwo.nextCursor).toBeNull()
        expect(pageTwo.deliveries[0]?.error).toBe('HTTP 500: ***')
    })

    it('rejects a cursor it did not issue', async () => {
        const { service } = setup()
        await expect(
            Effect.runPromise(
                service.deliveries({
                    cursor: encodeLogDrainDeliveryCursor({
                        createdAt: new Date('2026-01-01T00:00:00.000Z'),
                        id: 'not-a-uuid',
                    }),
                })
            )
        ).rejects.toMatchObject({ reason: expect.stringContaining('cursor') })
    })

    it('forwards flushNow and returns its honest summary', async () => {
        const { service, dispatcher } = setup()
        const result = await Effect.runPromise(service.flush())
        expect(dispatcher.flushNow).toHaveBeenCalledTimes(1)
        expect(result).toEqual({
            batches: 2,
            queue: { depth: 0, capacity: 5_000, dropped: 1 },
            at: '2026-01-01T00:00:20.000Z',
        })
    })
})
