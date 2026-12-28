import { Effect, Scope } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import {
    ControlPlaneLeaderService,
    LeaseStoreNotReadyError,
    type ControlPlaneLeaseAcquired,
    type ControlPlaneLeaseReleased,
    type ControlPlaneLeaseRenewed,
} from './control-plane-leader.service'
import { PostgresControlPlaneLeaseRecorder } from './control-plane-lease.recorder'

import type { PlatformControlStoreShape } from '../../platform-control/platform-control.store'
import type { DatabaseShape } from '../storage'

type QueryRow = Record<string, unknown>

function fakeClient(
    query: (sql: string, params: ReadonlyArray<unknown>) => QueryRow[]
) {
    const unsafe = vi.fn((sql: string, params: ReadonlyArray<unknown> = []) =>
        Effect.succeed(query(sql, params))
    )
    return {
        client: { unsafe } as never,
        unsafe,
    }
}

function fakePlatform(options: { remote: boolean }) {
    const platform = {
        remote: options.remote,
        recordLeaseAcquired: vi.fn((_record: ControlPlaneLeaseAcquired) =>
            Effect.void
        ),
        recordLeaseRenewed: vi.fn((_record: ControlPlaneLeaseRenewed) =>
            Effect.void
        ),
        recordLeaseReleased: vi.fn((_record: ControlPlaneLeaseReleased) =>
            Effect.void
        ),
    }
    return {
        platform: platform as unknown as PlatformControlStoreShape,
        spies: platform,
    }
}

const ACQUIRED: ControlPlaneLeaseAcquired = {
    lease: 'control-plane',
    holderId: 'holder-1',
    epoch: 3,
    acquiredAt: new Date('2026-12-18T10:00:00.000Z'),
    expiresAt: new Date('2026-12-18T10:00:30.000Z'),
}

const RENEWED: ControlPlaneLeaseRenewed = {
    lease: 'control-plane',
    holderId: 'holder-1',
    epoch: 3,
    renewedAt: new Date('2026-12-18T10:00:10.000Z'),
    expiresAt: new Date('2026-12-18T10:00:40.000Z'),
}

const RELEASED: ControlPlaneLeaseReleased = {
    lease: 'control-plane',
    holderId: 'holder-1',
    epoch: 3,
    releasedAt: new Date('2026-12-18T10:00:20.000Z'),
}

const PRECONDITION_SQL =
    "SELECT to_regclass('public.control_plane_leases') IS NOT NULL AS present"

describe('PostgresControlPlaneLeaseRecorder', () => {
    it('throws LeaseStoreNotReadyError before any raw write when the table is absent', async () => {
        const { client, unsafe } = fakeClient((sql) => {
            if (sql.includes('to_regclass')) return [{ present: false }]
            throw new Error(`unexpected write: ${sql}`)
        })
        const recorder = new PostgresControlPlaneLeaseRecorder(client)

        await expect(recorder.recordAcquired(ACQUIRED)).rejects.toBeInstanceOf(
            LeaseStoreNotReadyError
        )
        await expect(recorder.recordRenewed(RENEWED)).rejects.toBeInstanceOf(
            LeaseStoreNotReadyError
        )
        await expect(recorder.recordReleased(RELEASED)).rejects.toBeInstanceOf(
            LeaseStoreNotReadyError
        )

        expect(unsafe).toHaveBeenCalledTimes(3)
        for (const call of unsafe.mock.calls) {
            expect(call[0]).toBe(PRECONDITION_SQL)
            expect(call[1]).toEqual([])
        }
    })

    it('caches table readiness and runs holder-scoped raw SQL statements', async () => {
        const { client, unsafe } = fakeClient((sql) =>
            sql.includes('to_regclass') ? [{ present: true }] : []
        )
        const recorder = new PostgresControlPlaneLeaseRecorder(client)

        await recorder.recordAcquired(ACQUIRED)
        await recorder.recordRenewed(RENEWED)
        await recorder.recordReleased(RELEASED)

        const preconditionCalls = unsafe.mock.calls.filter(([sql]) =>
            sql.includes('to_regclass')
        )
        expect(preconditionCalls).toHaveLength(1)
        expect(unsafe).toHaveBeenCalledTimes(4)

        const insert = unsafe.mock.calls[1]
        expect(insert?.[0]).toContain('INSERT INTO control_plane_leases')
        expect(insert?.[0]).toContain('holder_id')
        expect(insert?.[1]).toEqual([
            ACQUIRED.lease,
            ACQUIRED.holderId,
            ACQUIRED.epoch,
            ACQUIRED.acquiredAt,
            ACQUIRED.expiresAt,
        ])

        const renew = unsafe.mock.calls[2]
        expect(renew?.[0]).toContain('UPDATE control_plane_leases')
        expect(renew?.[0]).toContain('renewed_at = $3')
        expect(renew?.[0]).toContain('expires_at = $4')
        expect(renew?.[0]).toContain(
            'WHERE lease = $1 AND holder_id = $2'
        )
        expect(renew?.[1]).toEqual([
            RENEWED.lease,
            RENEWED.holderId,
            RENEWED.renewedAt,
            RENEWED.expiresAt,
        ])

        const release = unsafe.mock.calls[3]
        expect(release?.[0]).toContain('UPDATE control_plane_leases')
        expect(release?.[0]).toContain('released_at = $3')
        expect(release?.[0]).toContain(
            'WHERE lease = $1 AND holder_id = $2'
        )
        expect(release?.[1]).toEqual([
            RELEASED.lease,
            RELEASED.holderId,
            RELEASED.releasedAt,
        ])
    })

    it('skips the local precondition and delegates to a remote platform store', async () => {
        const { client, unsafe } = fakeClient(() => {
            throw new Error('remote path must not query the local pool')
        })
        const { platform, spies } = fakePlatform({ remote: true })
        const recorder = new PostgresControlPlaneLeaseRecorder(client, platform)

        await recorder.recordAcquired(ACQUIRED)
        await recorder.recordRenewed(RENEWED)
        await recorder.recordReleased(RELEASED)

        expect(unsafe).not.toHaveBeenCalled()
        expect(spies.recordLeaseAcquired).toHaveBeenCalledWith(ACQUIRED)
        expect(spies.recordLeaseRenewed).toHaveBeenCalledWith(RENEWED)
        expect(spies.recordLeaseReleased).toHaveBeenCalledWith(RELEASED)
    })

    it('runs the precondition then delegates to a local platform store', async () => {
        let present = false
        const { client, unsafe } = fakeClient((sql) =>
            sql.includes('to_regclass') ? [{ present }] : []
        )
        const { platform, spies } = fakePlatform({ remote: false })
        const recorder = new PostgresControlPlaneLeaseRecorder(client, platform)

        await expect(recorder.recordAcquired(ACQUIRED)).rejects.toBeInstanceOf(
            LeaseStoreNotReadyError
        )
        expect(spies.recordLeaseAcquired).not.toHaveBeenCalled()

        present = true
        await recorder.recordAcquired(ACQUIRED)
        await recorder.recordRenewed(RENEWED)
        await recorder.recordReleased(RELEASED)

        expect(unsafe).toHaveBeenCalledTimes(2)
        for (const call of unsafe.mock.calls) {
            expect(call[0]).toBe(PRECONDITION_SQL)
        }
        expect(spies.recordLeaseAcquired).toHaveBeenCalledWith(ACQUIRED)
        expect(spies.recordLeaseRenewed).toHaveBeenCalledWith(RENEWED)
        expect(spies.recordLeaseReleased).toHaveBeenCalledWith(RELEASED)
    })

    it('probes the platform database handle for a local platform store', async () => {
        const global = fakeClient(() => {
            throw new Error('global pool must not be probed')
        })
        const platformDb = fakeClient((sql) =>
            sql.includes('to_regclass') ? [{ present: true }] : []
        )
        const { platform, spies } = fakePlatform({ remote: false })
        const recorder = new PostgresControlPlaneLeaseRecorder(
            global.client,
            platform,
            {
                db: { $client: platformDb.client },
            } as unknown as DatabaseShape
        )

        await recorder.recordAcquired(ACQUIRED)
        await recorder.recordRenewed(RENEWED)
        await recorder.recordReleased(RELEASED)

        expect(global.unsafe).not.toHaveBeenCalled()
        expect(platformDb.unsafe).toHaveBeenCalledTimes(1)
        expect(platformDb.unsafe.mock.calls[0]?.[0]).toBe(PRECONDITION_SQL)
        expect(spies.recordLeaseAcquired).toHaveBeenCalledWith(ACQUIRED)
        expect(spies.recordLeaseRenewed).toHaveBeenCalledWith(RENEWED)
        expect(spies.recordLeaseReleased).toHaveBeenCalledWith(RELEASED)
    })

    it('skips the probe on a remote platform store even when a platform handle is wired', async () => {
        const global = fakeClient(() => {
            throw new Error('global pool must not be probed')
        })
        const platformDb = fakeClient(() => {
            throw new Error('remote platform store must not probe platform_db')
        })
        const { platform, spies } = fakePlatform({ remote: true })
        const recorder = new PostgresControlPlaneLeaseRecorder(
            global.client,
            platform,
            {
                db: { $client: platformDb.client },
            } as unknown as DatabaseShape
        )

        await recorder.recordAcquired(ACQUIRED)

        expect(global.unsafe).not.toHaveBeenCalled()
        expect(platformDb.unsafe).not.toHaveBeenCalled()
        expect(spies.recordLeaseAcquired).toHaveBeenCalledWith(ACQUIRED)
    })

    it('keeps the leader advisory-lock session on the global pool while the recorder probes the platform handle', async () => {
        const reserve = vi.fn()
        const executeUnprepared = vi.fn((sql: string) => {
            if (sql.includes('pg_try_advisory_lock')) {
                return Effect.succeed([{ locked: true }])
            }
            return Effect.succeed([])
        })
        const globalPool = {
            reserve: Effect.gen(function* () {
                reserve()
                const scope = yield* Scope.Scope
                const connection = {
                    executeUnprepared,
                    release: vi.fn(),
                }
                yield* Scope.addFinalizer(
                    scope,
                    Effect.sync(() => {
                        connection.release()
                    })
                )
                return connection
            }),
        }
        const globalSql = fakeClient(() => {
            throw new Error('global raw SQL must not run for the platform store')
        })
        const platformDb = fakeClient((sql) =>
            sql.includes('to_regclass') ? [{ present: true }] : []
        )
        const { platform, spies } = fakePlatform({ remote: false })
        const recorder = new PostgresControlPlaneLeaseRecorder(
            globalSql.client,
            platform,
            {
                db: { $client: platformDb.client },
            } as unknown as DatabaseShape
        )
        const leader = new ControlPlaneLeaderService.live(
            globalPool as never,
            recorder
        )

        await expect(Effect.runPromise(leader.tryAcquire())).resolves.toBe(
            true
        )

        expect(reserve).toHaveBeenCalledTimes(1)
        expect(executeUnprepared).toHaveBeenCalledWith(
            expect.stringContaining('pg_try_advisory_lock($1, $2)'),
            [expect.any(Number), expect.any(Number)],
            undefined
        )
        expect(globalSql.unsafe).not.toHaveBeenCalled()
        expect(platformDb.unsafe).toHaveBeenCalledTimes(1)
        expect(platformDb.unsafe.mock.calls[0]?.[0]).toBe(PRECONDITION_SQL)
        expect(spies.recordLeaseAcquired).toHaveBeenCalledWith(
            expect.objectContaining({
                lease: 'control-plane',
                holderId: leader.holderId,
                epoch: 1,
            })
        )
    })
})
