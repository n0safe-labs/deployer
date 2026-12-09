import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { AttentionStateService } from './attention-state.service'

/**
 * The state store is one `app_config` row: reads are `select/from/where/limit`, writes are
 * `insert/values/onConflictDoUpdate`. These fakes speak just enough of that chain to prove
 * the WRITE outcome reaches the caller and that the persisted JSON is the intended one.
 */
function fakeDb(options: {
    stored?: unknown
    write?: () => Promise<unknown>
    read?: () => Promise<unknown>
}) {
    const saved: string[] = []
    const write = options.write ?? (() => Promise.resolve())
    return {
        saved,
        db: {
            select: () => ({
                from: () => ({
                    where: () => ({
                        limit:
                            options.read ??
                            (() =>
                                Promise.resolve(
                                    options.stored === undefined
                                        ? []
                                        : [
                                              {
                                                  value: JSON.stringify(
                                                      options.stored
                                                  ),
                                              },
                                          ]
                                )),
                    }),
                }),
            }),
            insert: () => ({
                values: (value: { value: string }) => {
                    saved.push(value.value)
                    return { onConflictDoUpdate: write }
                },
            }),
        },
    }
}

const run = <A, E>(
    effect: Effect.Effect<A, E, DatabasePort>,
    db: unknown
): Promise<A> =>
    Effect.runPromise(
        effect.pipe(Effect.provideService(DatabasePort, { db } as never))
    )

describe('AttentionStateService writes', () => {
    it('propagates a failed save instead of reporting success', async () => {
        const { db } = fakeDb({
            write: () => Promise.reject(new Error('database is down')),
        })

        const result = run(
            new AttentionStateService.live().markSeen('user-1'),
            db
        )

        await expect(result).rejects.toMatchObject({ _tag: 'StorageFailure' })
    })

    it('refuses a write when the stored state cannot be read', async () => {
        const { db, saved } = fakeDb({
            read: () => Promise.reject(new Error('database is down')),
        })

        await expect(
            run(new AttentionStateService.live().markSeen('user-1'), db)
        ).rejects.toMatchObject({ _tag: 'StorageFailure' })
        expect(saved).toEqual([])
    })

    it('returns the mark-seen watermark when the write lands', async () => {
        const { db } = fakeDb({})

        await expect(
            run(new AttentionStateService.live().markSeen('user-1'), db)
        ).resolves.toEqual(expect.any(String))
    })

    it('restores a fingerprint from both quieted sets in one write', async () => {
        const { db, saved } = fakeDb({
            stored: {
                seenAt: null,
                snoozed: { 'node:n1:silent:1': '2026-12-10T00:00:00.000Z' },
                dismissed: ['node:n1:silent:1', 'mesh:interface:down@x'],
            },
        })

        await run(
            new AttentionStateService.live().restore(
                'user-1',
                'node:n1:silent:1'
            ),
            db
        )

        expect(saved).toHaveLength(1)
        expect(JSON.parse(saved[0] ?? '{}')).toEqual({
            seenAt: null,
            snoozed: {},
            dismissed: ['mesh:interface:down@x'],
        })
    })
})
