import { describe, expect, it } from 'vitest'

import { LogDrainBatcher } from './log-drain.batcher'
import { normalizeLogDrainFilter } from './log-drain.rules'

import type { LogDrainDestination, LogDrainRecord } from './log-drain.types'

const drain = (
    id: string,
    overrides: Partial<LogDrainDestination> = {}
): LogDrainDestination => ({
    id,
    name: id,
    kind: 'webhook',
    url: 'https://logs.example.com/ingest',
    enabled: true,
    headers: null,
    token: null,
    filters: normalizeLogDrainFilter(null),
    batchSize: 100,
    flushIntervalMs: 5000,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    ...overrides,
})

const record = (id: string, overrides: Partial<LogDrainRecord> = {}) => ({
    id,
    deploymentId: 'deployment-1',
    serviceId: 'service-1',
    projectId: 'project-1',
    serviceName: 'api',
    environment: 'production',
    level: 'info' as const,
    message: `line ${id}`,
    phase: null,
    step: null,
    stage: null,
    timestamp: new Date('2026-01-01T00:00:00.000Z'),
    ...overrides,
})

describe('LogDrainBatcher', () => {
    it('flushes when a destination reaches its batch size', () => {
        const batcher = new LogDrainBatcher()
        const destination = drain('a', {
            batchSize: 2,
            flushIntervalMs: 60_000,
        })
        batcher.record(record('1'))
        expect(batcher.takeDue([destination], 1_000)).toEqual([])
        batcher.record(record('2'))
        const batches = batcher.takeDue([destination], 1_001)
        expect(batches).toHaveLength(1)
        expect(batches[0]?.records.map((line) => line.id)).toEqual(['1', '2'])
    })

    it('flushes a partial batch after the destination flush interval', () => {
        const batcher = new LogDrainBatcher()
        const destination = drain('a', {
            batchSize: 100,
            flushIntervalMs: 5_000,
        })
        batcher.record(record('1'))
        expect(batcher.takeDue([destination], 1_000)).toEqual([])
        const batches = batcher.takeDue([destination], 6_000)
        expect(batches[0]?.records).toHaveLength(1)
    })

    it('applies filters per destination', () => {
        const batcher = new LogDrainBatcher()
        const destination = drain('a', {
            batchSize: 1,
            filters: normalizeLogDrainFilter({ minLevel: 'error' }),
        })
        batcher.record(record('info'))
        expect(batcher.takeDue([destination], 6_000)).toEqual([])
        batcher.record(record('error', { level: 'error' }))
        expect(batcher.takeDue([destination], 6_001)[0]?.records[0]?.id).toBe(
            'error'
        )
    })

    it('drops the oldest line when the bounded queue is full', () => {
        const batcher = new LogDrainBatcher(2, 100)
        batcher.record(record('1'))
        batcher.record(record('2'))
        batcher.record(record('3'))
        expect(batcher.dropped()).toBe(1)
        const batches = batcher.takeDue(
            [drain('a', { batchSize: 2, flushIntervalMs: 60_000 })],
            11
        )
        expect(batches[0]?.records.map((line) => line.id)).toEqual(['2', '3'])
    })

    it('takes a not-yet-due partial batch when forced', () => {
        const batcher = new LogDrainBatcher()
        const destination = drain('a', {
            batchSize: 100,
            flushIntervalMs: 60_000,
        })
        batcher.record(record('1'))
        expect(batcher.takeDue([destination], 1_000)).toEqual([])
        const forced = batcher.takeDue([destination], 1_001, true)
        expect(forced[0]?.records.map((line) => line.id)).toEqual(['1'])
        expect(batcher.depth()).toBe(0)
    })

    it('drops pending lines for a destination that was disabled', () => {
        const batcher = new LogDrainBatcher()
        const destination = drain('a', {
            batchSize: 2,
            flushIntervalMs: 60_000,
        })
        batcher.record(record('1'))
        expect(batcher.takeDue([destination], 1_000)).toEqual([])
        expect(batcher.takeDue([], 1_001)).toEqual([])
        expect(batcher.depth()).toBe(0)
    })
})
