import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { PlatformControlStore } from '../../platform-control/platform-control.store'
import {
    CoreEventLogRepository,
    sanitizeForPostgres,
    type CoreEventLogPersistInput,
    type CoreEventLogRecord,
} from './core-event-log.repository'

import type { PlatformControlStoreShape } from '../../platform-control/platform-control.store'

/**
 * Postgres rejects U+0000 in `text` and `jsonb`, so a single NUL in one row
 * failed the WHOLE `insertMany` batch and the audit log stayed unwritable while
 * its queue grew. These are the shapes that actually carry it.
 */
describe('sanitizeForPostgres', () => {
    it('removes NUL from a plain string', () => {
        expect(sanitizeForPostgres('before\u0000after')).toBe('beforeafter')
    })

    it('leaves a string without NUL untouched (identity, not a copy)', () => {
        const value = 'clean'
        expect(sanitizeForPostgres(value)).toBe(value)
    })

    it('removes NUL from nested strings in an object', () => {
        const input = {
            stepId: 'provis\u0000ioning',
            nested: { log: 'a\u0000b' },
        }
        expect(sanitizeForPostgres(input)).toEqual({
            stepId: 'provisioning',
            nested: { log: 'ab' },
        })
    })

    it('removes NUL from array entries', () => {
        expect(sanitizeForPostgres(['a\u0000', 'b'])).toEqual(['a', 'b'])
    })

    it('removes NUL from a KEY as well as a value', () => {
        // A key is a string too, and breaks the insert the same way.
        expect(sanitizeForPostgres({ 'k\u0000ey': 'v' })).toEqual({ key: 'v' })
    })

    it('preserves non-plain objects so the driver keeps their type', () => {
        // Rebuilding a Date as a plain object would send an empty record.
        const date = new Date('2026-10-07T00:00:00.000Z')
        const result = sanitizeForPostgres({ at: date }) as { at: unknown }
        expect(result.at).toBe(date)
        expect(result.at).toBeInstanceOf(Date)
    })

    it('passes through primitives that cannot contain a NUL', () => {
        expect(sanitizeForPostgres(42)).toBe(42)
        expect(sanitizeForPostgres(true)).toBe(true)
        expect(sanitizeForPostgres(null)).toBeNull()
        expect(sanitizeForPostgres<unknown>(undefined)).toBeUndefined()
    })

    it('handles deep nesting without losing structure', () => {
        const input = { a: [{ b: 'x\u0000y' }, 'z\u0000'] }
        expect(sanitizeForPostgres(input)).toEqual({ a: [{ b: 'xy' }, 'z'] })
    })
})

function fakePlatformControlStore(rows: CoreEventLogRecord[] = []) {
    const appendCoreEventLogs = vi.fn((logs: CoreEventLogPersistInput[]) =>
        Effect.succeed({ appended: logs.length })
    )
    const findRecentCoreEventLogsByEventKey = vi.fn(() =>
        Effect.succeed(rows)
    )
    const findRecentCoreEventLogsByEventName = vi.fn(() =>
        Effect.succeed(rows)
    )
    const store = {
        appendCoreEventLogs,
        findRecentCoreEventLogsByEventKey,
        findRecentCoreEventLogsByEventName,
    } as unknown as PlatformControlStoreShape
    return {
        store,
        appendCoreEventLogs,
        findRecentCoreEventLogsByEventKey,
        findRecentCoreEventLogsByEventName,
    }
}

describe('CoreEventLogRepository over PlatformControlStore', () => {
    it('sanitizes NUL characters before appending logs', async () => {
        const { store, appendCoreEventLogs } = fakePlatformControlStore()
        const repository = new CoreEventLogRepository.live()

        await Effect.runPromise(
            repository
                .insertMany([
                    {
                        namespace: 'n\u0000s',
                        eventName: 'ev\u0000ent',
                        eventKey: 'k\u0000ey',
                        sequence: 1,
                        input: { stepId: 'provis\u0000ioning' },
                        output: { log: 'a\u0000b' },
                        emittedAt: new Date('2026-01-01T00:00:00.000Z'),
                    },
                ])
                .pipe(Effect.provideService(PlatformControlStore, store))
        )

        expect(appendCoreEventLogs).toHaveBeenCalledWith([
            {
                namespace: 'ns',
                eventName: 'event',
                eventKey: 'key',
                sequence: 1,
                input: { stepId: 'provisioning' },
                output: { log: 'ab' },
                emittedAt: new Date('2026-01-01T00:00:00.000Z'),
            },
        ])
    })

    it('maps recent event-key rows returned by the control store', async () => {
        const emittedAt = new Date('2026-01-01T00:00:00.000Z')
        const row = {
            namespace: 'ns',
            eventName: 'event',
            eventKey: 'key',
            sequence: 1,
            input: {},
            output: {},
            emittedAt,
        }
        const {
            store,
            findRecentCoreEventLogsByEventKey,
        } = fakePlatformControlStore([row])
        const repository = new CoreEventLogRepository.live()

        const records = await Effect.runPromise(
            repository
                .findRecentByEventKey({
                    namespace: 'ns',
                    eventName: 'event',
                    eventKey: 'key',
                    limit: 10,
                })
                .pipe(Effect.provideService(PlatformControlStore, store))
        )

        expect(records).toEqual([row])
        expect(findRecentCoreEventLogsByEventKey).toHaveBeenCalledWith({
            namespace: 'ns',
            eventName: 'event',
            eventKey: 'key',
            limit: 10,
        })
    })

    it('maps recent event-name rows returned by the control store', async () => {
        const emittedAt = new Date('2026-01-01T00:00:00.000Z')
        const row = {
            namespace: 'ns',
            eventName: 'event',
            eventKey: 'key',
            sequence: 1,
            input: {},
            output: {},
            emittedAt,
        }
        const {
            store,
            findRecentCoreEventLogsByEventName,
        } = fakePlatformControlStore([row])
        const repository = new CoreEventLogRepository.live()

        const records = await Effect.runPromise(
            repository
                .findRecentByEventName({
                    namespace: 'ns',
                    eventName: 'event',
                    limit: 10,
                })
                .pipe(Effect.provideService(PlatformControlStore, store))
        )

        expect(records).toEqual([row])
        expect(findRecentCoreEventLogsByEventName).toHaveBeenCalledWith({
            namespace: 'ns',
            eventName: 'event',
            limit: 10,
        })
    })
})
