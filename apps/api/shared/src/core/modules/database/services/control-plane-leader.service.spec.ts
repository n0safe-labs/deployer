import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import {
    ControlPlaneLeaderService,
    type ControlPlaneLeaseRecorder,
} from './control-plane-leader.service'

import type { Pool } from 'pg'

function recordingRecorder() {
    return {
        recordAcquired: vi.fn(),
        recordReleased: vi.fn(),
        recordRenewed: vi.fn(),
    } satisfies ControlPlaneLeaseRecorder
}

/** A pool whose connection answers the try-lock with `locked`, and pings with `alive`. */
function fakePool(locked: boolean, alive = true) {
    const client = {
        query: vi.fn((sql: string) => {
            if (sql.includes('pg_try_advisory_lock'))
                return Promise.resolve({ rows: [{ locked }] })
            if (sql === 'SELECT 1' && !alive)
                return Promise.reject(new Error('connection lost'))
            return Promise.resolve({ rows: [] })
        }),
        release: vi.fn(),
    }
    const pool = { connect: vi.fn(() => Promise.resolve(client)) }
    return {
        pool,
        client,
        service: new ControlPlaneLeaderService.live(pool as unknown as Pool),
    }
}

/** A pool that hands out one connection per `connect()`, so failover can be observed. */
function poolSequence(outcomes: boolean[]) {
    const clients = outcomes.map((locked) => ({
        query: vi.fn((sql: string) =>
            Promise.resolve(
                sql.includes('pg_try_advisory_lock')
                    ? { rows: [{ locked }] }
                    : { rows: [] }
            )
        ),
        release: vi.fn(),
    }))
    let next = 0
    const pool = {
        connect: vi.fn(() =>
            Promise.resolve(clients[Math.min(next++, clients.length - 1)]!)
        ),
    }
    return { pool, clients }
}

describe('ControlPlaneLeaderService', () => {
    it('takes the lease on a dedicated session connection', async () => {
        const { pool, client, service } = fakePool(true)

        await expect(Effect.runPromise(service.tryAcquire())).resolves.toBe(
            true
        )
        expect(service.isLeader()).toBe(true)
        expect(pool.connect).toHaveBeenCalledTimes(1)
        expect(client.query).toHaveBeenCalledWith(
            expect.stringContaining('pg_try_advisory_lock($1, $2)'),
            [expect.any(Number), expect.any(Number)]
        )

        // Held: a second attempt reuses the session instead of opening another.
        await expect(Effect.runPromise(service.tryAcquire())).resolves.toBe(
            true
        )
        expect(pool.connect).toHaveBeenCalledTimes(1)
    })

    it('stays a follower when a peer holds the lease, and hands the connection back', async () => {
        const { client, service } = fakePool(false)

        await expect(Effect.runPromise(service.tryAcquire())).resolves.toBe(
            false
        )
        expect(service.isLeader()).toBe(false)
        expect(client.release).toHaveBeenCalledTimes(1)
    })

    it('drops a dead session and takes a fresh lease instead of trusting it', async () => {
        const { pool, client, service } = fakePool(true, false)

        await Effect.runPromise(service.tryAcquire())
        expect(service.isLeader()).toBe(true)

        // The ping fails: the session is gone, so it is released and a new one is elected.
        await expect(Effect.runPromise(service.tryAcquire())).resolves.toBe(
            true
        )
        expect(service.isLeader()).toBe(true)
        expect(client.release).toHaveBeenCalledTimes(1)
        expect(pool.connect).toHaveBeenCalledTimes(2)
    })

    it('takes over after the previous leader is gone', async () => {
        const { pool, clients } = poolSequence([false, true])
        const service = new ControlPlaneLeaderService.live(
            pool as unknown as Pool
        )

        await expect(Effect.runPromise(service.tryAcquire())).resolves.toBe(
            false
        )
        await expect(Effect.runPromise(service.tryAcquire())).resolves.toBe(
            true
        )
        expect(service.isLeader()).toBe(true)
        expect(clients[0]!.release).toHaveBeenCalledTimes(1)
    })

    it('holds independent duty leases on independent sessions', async () => {
        const first = {
            query: vi.fn((sql: string, _params?: readonly unknown[]) =>
                Promise.resolve(
                    sql.includes('pg_try_advisory_lock')
                        ? { rows: [{ locked: true }] }
                        : { rows: [] }
                )
            ),
            release: vi.fn(),
        }
        const second = {
            query: vi.fn((sql: string, _params?: readonly unknown[]) =>
                Promise.resolve(
                    sql.includes('pg_try_advisory_lock')
                        ? { rows: [{ locked: true }] }
                        : { rows: [] }
                )
            ),
            release: vi.fn(),
        }
        const pool = {
            connect: vi
                .fn()
                .mockResolvedValueOnce(first)
                .mockResolvedValueOnce(second),
        }
        const service = new ControlPlaneLeaderService.live(
            pool as unknown as Pool
        )

        await expect(Effect.runPromise(service.tryAcquire())).resolves.toBe(
            true
        )
        await expect(
            Effect.runPromise(service.tryAcquire('fleet/status-check'))
        ).resolves.toBe(true)

        expect(service.isLeader()).toBe(true)
        expect(service.isLeader('fleet/status-check')).toBe(true)
        // The two duties use different advisory-lock keys.
        expect(first.query).toHaveBeenCalledWith(
            expect.stringContaining('pg_try_advisory_lock'),
            [expect.any(Number), expect.any(Number)]
        )
        expect(second.query).toHaveBeenCalledWith(
            expect.stringContaining('pg_try_advisory_lock'),
            [expect.any(Number), expect.any(Number)]
        )
        expect(first.query.mock.calls[0]?.[1]).not.toEqual(
            second.query.mock.calls[0]?.[1]
        )

        await Effect.runPromise(service.release('fleet/status-check'))
        expect(second.release).toHaveBeenCalledTimes(1)
        expect(service.isLeader('fleet/status-check')).toBe(false)
        expect(service.isLeader()).toBe(true)

        await Effect.runPromise(service.release())
        expect(first.release).toHaveBeenCalledTimes(1)
        expect(service.isLeader()).toBe(false)
    })

    it('releases the session on teardown, idempotently', async () => {
        const { client, service } = fakePool(true)

        await Effect.runPromise(service.tryAcquire())
        await Effect.runPromise(service.release())

        expect(client.query).toHaveBeenLastCalledWith(
            expect.stringContaining('pg_advisory_unlock($1, $2)'),
            [expect.any(Number), expect.any(Number)]
        )
        expect(client.release).toHaveBeenCalledTimes(1)

        await Effect.runPromise(service.release())
        expect(client.release).toHaveBeenCalledTimes(1)
    })
})

describe('ControlPlaneLeaderService fencing and recorder', () => {
    it('starts at epoch 0 and records epoch 1 on the first acquisition', async () => {
        const recorder = recordingRecorder()
        const { pool } = fakePool(true)
        const service = new ControlPlaneLeaderService.live(
            pool as unknown as Pool,
            recorder
        )

        expect(service.epoch()).toBe(0)
        expect(service.holderId).toMatch(/^[0-9a-f-]{36}$/)

        await Effect.runPromise(service.tryAcquire())

        expect(service.epoch()).toBe(1)
        expect(recorder.recordAcquired).toHaveBeenCalledTimes(1)
        expect(recorder.recordAcquired).toHaveBeenCalledWith({
            lease: 'control-plane',
            holderId: service.holderId,
            epoch: 1,
            acquiredAt: expect.any(Date),
            expiresAt: expect.any(Date),
        })
    })

    it('increments the epoch when the dead session is replaced by a fresh one', async () => {
        const recorder = recordingRecorder()
        // The single fake client's liveness ping always fails, so the second acquire must replace it.
        const { pool } = fakePool(true, false)
        const service = new ControlPlaneLeaderService.live(
            pool as unknown as Pool,
            recorder
        )

        await Effect.runPromise(service.tryAcquire())
        await Effect.runPromise(service.tryAcquire())

        expect(service.isLeader()).toBe(true)
        expect(service.epoch()).toBe(2)
        expect(recorder.recordAcquired).toHaveBeenCalledTimes(2)
        expect(
            recorder.recordAcquired.mock.calls.map((call) => call[0].epoch)
        ).toEqual([1, 2])
    })

    it('does not lose leadership when the recorder throws or rejects', async () => {
        const recorder: ControlPlaneLeaseRecorder = {
            recordAcquired: () => {
                throw new Error('control_plane_leases is unavailable')
            },
            recordReleased: () => Promise.reject(new Error('down')),
            recordRenewed: () => Promise.reject(new Error('down')),
        }
        const { pool } = fakePool(true)
        const service = new ControlPlaneLeaderService.live(
            pool as unknown as Pool,
            recorder
        )

        await expect(Effect.runPromise(service.tryAcquire())).resolves.toBe(
            true
        )
        expect(service.isLeader()).toBe(true)
        expect(service.epoch()).toBe(1)

        await expect(Effect.runPromise(service.heartbeat())).resolves.toBe(true)
        await expect(
            Effect.runPromise(service.release())
        ).resolves.toBeUndefined()
    })

    it('records a release with the held epoch and returns epoch 0 afterwards', async () => {
        const recorder = recordingRecorder()
        const { pool } = fakePool(true)
        const service = new ControlPlaneLeaderService.live(
            pool as unknown as Pool,
            recorder
        )

        await Effect.runPromise(service.tryAcquire())
        await Effect.runPromise(service.release())

        expect(service.epoch()).toBe(0)
        expect(recorder.recordReleased).toHaveBeenCalledWith({
            lease: 'control-plane',
            holderId: service.holderId,
            epoch: 1,
            releasedAt: expect.any(Date),
        })
    })

    it('renews on every tick while leader, without opening another session', async () => {
        const recorder = recordingRecorder()
        const { pool, client } = fakePool(true)
        const service = new ControlPlaneLeaderService.live(
            pool as unknown as Pool,
            recorder
        )

        await Effect.runPromise(service.tryAcquire())
        await Effect.runPromise(service.tryAcquire())
        await Effect.runPromise(service.tryAcquire())

        expect(pool.connect).toHaveBeenCalledTimes(1)
        expect(recorder.recordRenewed).toHaveBeenCalledTimes(2)
        for (const call of recorder.recordRenewed.mock.calls) {
            expect(call[0]).toMatchObject({
                lease: 'control-plane',
                holderId: service.holderId,
                epoch: 1,
                renewedAt: expect.any(Date),
                expiresAt: expect.any(Date),
            })
        }
        expect(
            client.query.mock.calls.filter(([sql]) => sql === 'SELECT 1')
        ).toHaveLength(2)
    })

    it('retries a failed acquire record on the next tick instead of leaving the row missing', async () => {
        const recorder = recordingRecorder()
        recorder.recordAcquired.mockRejectedValueOnce(
            new Error('relation "control_plane_leases" does not exist')
        )
        const { pool } = fakePool(true)
        const service = new ControlPlaneLeaderService.live(
            pool as unknown as Pool,
            recorder
        )

        await expect(Effect.runPromise(service.tryAcquire())).resolves.toBe(
            true
        )
        expect(service.isLeader()).toBe(true)
        expect(recorder.recordAcquired).toHaveBeenCalledTimes(1)

        // The next tick retries the INSERT, not a renewal that would update zero rows.
        await expect(Effect.runPromise(service.tryAcquire())).resolves.toBe(
            true
        )
        expect(recorder.recordAcquired).toHaveBeenCalledTimes(2)
        expect(recorder.recordRenewed).not.toHaveBeenCalled()
        expect(recorder.recordAcquired.mock.calls[1]?.[0]).toMatchObject({
            lease: 'control-plane',
            holderId: service.holderId,
            epoch: 1,
            acquiredAt: expect.any(Date),
            expiresAt: expect.any(Date),
        })
    })

    it('heartbeat renews a live session, then drops a dead one', async () => {
        let alive = true
        const client = {
            query: vi.fn((sql: string) => {
                if (sql === 'SELECT 1' && !alive)
                    return Promise.reject(new Error('connection lost'))
                if (sql.includes('pg_try_advisory_lock'))
                    return Promise.resolve({ rows: [{ locked: true }] })
                return Promise.resolve({ rows: [] })
            }),
            release: vi.fn(),
        }
        const pool = { connect: vi.fn(() => Promise.resolve(client)) }
        const recorder = recordingRecorder()
        const service = new ControlPlaneLeaderService.live(
            pool as unknown as Pool,
            recorder
        )

        await Effect.runPromise(service.tryAcquire())

        await expect(Effect.runPromise(service.heartbeat())).resolves.toBe(true)
        expect(service.isLeader()).toBe(true)
        expect(recorder.recordRenewed).toHaveBeenCalledWith({
            lease: 'control-plane',
            holderId: service.holderId,
            epoch: 1,
            renewedAt: expect.any(Date),
            expiresAt: expect.any(Date),
        })

        alive = false
        await expect(Effect.runPromise(service.heartbeat())).resolves.toBe(
            false
        )
        expect(service.isLeader()).toBe(false)
        expect(service.epoch()).toBe(0)
        expect(client.release).toHaveBeenCalledTimes(1)

        // Nothing held: a heartbeat is an answer, not an error.
        await expect(Effect.runPromise(service.heartbeat())).resolves.toBe(
            false
        )
    })
})
