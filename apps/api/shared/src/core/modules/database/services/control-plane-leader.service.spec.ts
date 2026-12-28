import { Cause, Effect, Logger, Scope } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { StorageFailure } from '../storage'

import {
    ControlPlaneLeaderService,
    LeaseStoreNotReadyError,
    describeRecorderCause,
    type ControlPlaneLeaseRecorder,
} from './control-plane-leader.service'

type FakeConnection = {
    readonly executeUnprepared: ReturnType<typeof vi.fn>
    readonly release: ReturnType<typeof vi.fn>
}

function recordingRecorder() {
    return {
        recordAcquired: vi.fn(),
        recordReleased: vi.fn(),
        recordRenewed: vi.fn(),
    } satisfies ControlPlaneLeaseRecorder
}

function captureLogs() {
    const entries: { level: string; message: string }[] = []
    const layer = Logger.layer([
        Logger.make(({ message, logLevel }) => {
            entries.push({ level: logLevel, message: String(message) })
        }),
    ])
    return {
        layer,
        warnings: () =>
            entries.filter((entry) => entry.level === 'Warn'),
        infos: () => entries.filter((entry) => entry.level === 'Info'),
    }
}

/** A connection that answers the try-lock with `locked`, and pings with `alive`. */
function connectionFor(locked: boolean, alive = true): FakeConnection {
    return {
        release: vi.fn(),
        executeUnprepared: vi.fn((sql: string) => {
            if (sql.includes('pg_try_advisory_lock'))
                return Effect.succeed([{ locked }])
            if (sql === 'SELECT 1' && !alive)
                return Effect.fail(new Error('connection lost'))
            return Effect.succeed([])
        }),
    }
}

/** A PgClient whose `reserve` leases one fake session per acquisition. */
function fakeClient(options: {
    locked?: boolean
    alive?: boolean
    connections?: FakeConnection[]
} = {}) {
    const pool = options.connections ?? []
    let next = 0
    const reserveCalls = vi.fn()
    const reserve = Effect.gen(function* () {
        reserveCalls()
        const scope = yield* Scope.Scope
        const connection =
            pool[next] ??
            connectionFor(options.locked ?? true, options.alive ?? true)
        next += 1
        yield* Scope.addFinalizer(
            scope,
            Effect.sync(() => {
                ;(connection.release as unknown as () => void)()
            })
        )
        return connection
    })
    return { client: { reserve }, reserveCalls }
}

/** A client with one session that answers the try-lock with `locked`, and pings with `alive`. */
function fakePool(locked: boolean, alive = true) {
    const connection = connectionFor(locked, alive)
    const { client, reserveCalls } = fakeClient({
        locked,
        alive,
        connections: [connection],
    })
    return {
        client,
        reserveCalls,
        connection,
        service: new ControlPlaneLeaderService.live(client as never),
    }
}

/** A client that hands out one session per reservation, so failover can be observed. */
function poolSequence(outcomes: boolean[]) {
    const connections = outcomes.map((locked) => connectionFor(locked))
    const { client, reserveCalls } = fakeClient({ connections })
    return { client, connections, reserveCalls }
}

describe('describeRecorderCause', () => {
    it('unwraps StorageFailure wrappers to the SQLSTATE and safe relation message', () => {
        const pgError = Object.assign(
            new Error('relation "control_plane_leases" does not exist'),
            {
                code: '42P01',
                schema: 'public',
                table: 'control_plane_leases',
            }
        )
        const drizzleWrapper = new Error(
            'Failed query: insert into control_plane_leases (lease) values ($1) params: secret-param',
            { cause: pgError }
        )
        const failure = new StorageFailure({ cause: drizzleWrapper })

        expect(failure.publicMessage()).toBe('The store is unavailable.')

        const described = describeRecorderCause(failure)
        expect(described).toContain('42P01')
        expect(described).toContain(
            'relation "control_plane_leases" does not exist'
        )
        expect(described).toContain('table=control_plane_leases')
        expect(described).not.toContain('Failed query')
        expect(described).not.toContain('secret-param')
        expect(described).not.toContain('params:')
        expect(described).not.toContain('The store is unavailable.')
    })

    it('reads Effect Cause fail reasons without leaking wrapper text', () => {
        const pgError = Object.assign(
            new Error('relation "control_plane_leases" does not exist'),
            { code: '42P01' }
        )
        const described = describeRecorderCause(Cause.fail(pgError))
        expect(described).toContain('42P01')
        expect(described).toContain(
            'relation "control_plane_leases" does not exist'
        )
    })
})

describe('ControlPlaneLeaderService', () => {
    it('takes the lease on a dedicated session connection', async () => {
        const { reserveCalls, connection, service } = fakePool(true)

        await expect(Effect.runPromise(service.tryAcquire())).resolves.toBe(
            true
        )
        expect(service.isLeader()).toBe(true)
        expect(reserveCalls).toHaveBeenCalledTimes(1)
        expect(connection.executeUnprepared).toHaveBeenCalledWith(
            expect.stringContaining('pg_try_advisory_lock($1, $2)'),
            [expect.any(Number), expect.any(Number)],
            undefined
        )

        // Held: a second attempt reuses the session instead of opening another.
        await expect(Effect.runPromise(service.tryAcquire())).resolves.toBe(
            true
        )
        expect(reserveCalls).toHaveBeenCalledTimes(1)
    })

    it('stays a follower when a peer holds the lease, and returns the connection', async () => {
        const { connection, service } = fakePool(false)

        await expect(Effect.runPromise(service.tryAcquire())).resolves.toBe(
            false
        )
        expect(service.isLeader()).toBe(false)
        expect(connection.release).toHaveBeenCalledTimes(1)
    })

    it('drops a dead session and takes a fresh lease instead of trusting it', async () => {
        const { reserveCalls, connection, service } = fakePool(true, false)

        await Effect.runPromise(service.tryAcquire())
        expect(service.isLeader()).toBe(true)

        // The ping fails: the session is gone, so it is released and a new one is elected.
        await expect(Effect.runPromise(service.tryAcquire())).resolves.toBe(
            true
        )
        expect(service.isLeader()).toBe(true)
        expect(connection.release).toHaveBeenCalledTimes(1)
        expect(reserveCalls).toHaveBeenCalledTimes(2)
    })

    it('takes over after the previous leader is gone', async () => {
        const { client, connections } = poolSequence([false, true])
        const service = new ControlPlaneLeaderService.live(client as never)

        await expect(Effect.runPromise(service.tryAcquire())).resolves.toBe(
            false
        )
        await expect(Effect.runPromise(service.tryAcquire())).resolves.toBe(
            true
        )
        expect(service.isLeader()).toBe(true)
        expect(connections[0]!.release).toHaveBeenCalledTimes(1)
    })

    it('holds independent duty leases on independent sessions', async () => {
        const first = connectionFor(true)
        const second = connectionFor(true)
        const { client } = fakeClient({ connections: [first, second] })
        const service = new ControlPlaneLeaderService.live(client as never)

        await expect(Effect.runPromise(service.tryAcquire())).resolves.toBe(
            true
        )
        await expect(
            Effect.runPromise(service.tryAcquire('fleet/status-check'))
        ).resolves.toBe(true)

        expect(service.isLeader()).toBe(true)
        expect(service.isLeader('fleet/status-check')).toBe(true)
        // The two duties use different advisory-lock keys.
        expect(first.executeUnprepared).toHaveBeenCalledWith(
            expect.stringContaining('pg_try_advisory_lock'),
            [expect.any(Number), expect.any(Number)],
            undefined
        )
        expect(second.executeUnprepared).toHaveBeenCalledWith(
            expect.stringContaining('pg_try_advisory_lock'),
            [expect.any(Number), expect.any(Number)],
            undefined
        )
        expect(first.executeUnprepared.mock.calls[0]?.[1]).not.toEqual(
            second.executeUnprepared.mock.calls[0]?.[1]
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
        const { connection, service } = fakePool(true)

        await Effect.runPromise(service.tryAcquire())
        await Effect.runPromise(service.release())

        expect(connection.executeUnprepared).toHaveBeenLastCalledWith(
            expect.stringContaining('pg_advisory_unlock($1, $2)'),
            [expect.any(Number), expect.any(Number)],
            undefined
        )
        expect(connection.release).toHaveBeenCalledTimes(1)

        await Effect.runPromise(service.release())
        expect(connection.release).toHaveBeenCalledTimes(1)
    })
})

describe('ControlPlaneLeaderService fencing and recorder', () => {
    it('starts at epoch 0 and records epoch 1 on the first acquisition', async () => {
        const recorder = recordingRecorder()
        const { client } = fakePool(true)
        const service = new ControlPlaneLeaderService.live(
            client as never,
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
        // The first fake connection's liveness ping always fails, so the second acquire must replace it.
        const { client } = fakePool(true, false)
        const service = new ControlPlaneLeaderService.live(
            client as never,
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
        const { client } = fakePool(true)
        const service = new ControlPlaneLeaderService.live(
            client as never,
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
        const { client } = fakePool(true)
        const service = new ControlPlaneLeaderService.live(
            client as never,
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
        const { client, reserveCalls, connection } = fakePool(true)
        const service = new ControlPlaneLeaderService.live(
            client as never,
            recorder
        )

        await Effect.runPromise(service.tryAcquire())
        await Effect.runPromise(service.tryAcquire())
        await Effect.runPromise(service.tryAcquire())

        expect(reserveCalls).toHaveBeenCalledTimes(1)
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
            connection.executeUnprepared.mock.calls.filter(
                ([sql]) => sql === 'SELECT 1'
            )
        ).toHaveLength(2)
    })

    it('retries a failed acquire record after backoff instead of leaving the row missing', async () => {
        let now = 1_000_000
        const recorder = recordingRecorder()
        recorder.recordAcquired.mockRejectedValueOnce(
            new Error('relation "control_plane_leases" does not exist')
        )
        const { client } = fakePool(true)
        const service = new ControlPlaneLeaderService.live(
            client as never,
            recorder,
            { now: () => now, random: () => 0.5 }
        )

        await expect(Effect.runPromise(service.tryAcquire())).resolves.toBe(
            true
        )
        expect(service.isLeader()).toBe(true)
        expect(recorder.recordAcquired).toHaveBeenCalledTimes(1)

        // Default backoff at random 0.5 is 3750ms: within it the tick skips the write.
        now += 3_749
        await expect(Effect.runPromise(service.tryAcquire())).resolves.toBe(
            true
        )
        expect(recorder.recordAcquired).toHaveBeenCalledTimes(1)
        expect(recorder.recordRenewed).not.toHaveBeenCalled()

        // After backoff the next tick retries the INSERT, not a renewal that would update zero rows.
        now += 1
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

    it('throttles repeated identical failures, backs off with jitter, and logs one recovery', async () => {
        let now = 1_000_000
        const logs = captureLogs()
        const recorder = recordingRecorder()
        const failure = new Error(
            'relation "control_plane_leases" does not exist'
        )
        recorder.recordAcquired.mockRejectedValue(failure)
        const { client } = fakePool(true)
        const service = new ControlPlaneLeaderService.live(
            client as never,
            recorder,
            {
                now: () => now,
                random: () => 0.5,
                baseBackoffMs: 1_000,
                maxBackoffMs: 2_000,
            }
        )
        const tick = () =>
            Effect.runPromise(
                service.tryAcquire().pipe(Effect.provide(logs.layer))
            )

        await expect(tick()).resolves.toBe(true)
        expect(recorder.recordAcquired).toHaveBeenCalledTimes(1)
        expect(logs.warnings()).toHaveLength(1)
        expect(logs.warnings()[0]?.message).toContain('acquire')
        expect(logs.warnings()[0]?.message).toContain(
            'relation "control_plane_leases" does not exist'
        )

        // First backoff: 1000 * 0.75 = 750ms. Inside the window no write, no log.
        now += 749
        await expect(tick()).resolves.toBe(true)
        expect(recorder.recordAcquired).toHaveBeenCalledTimes(1)
        expect(logs.warnings()).toHaveLength(1)

        // At 750ms: retry fails with the same signature, suppressed silently.
        now += 1
        await tick()
        expect(recorder.recordAcquired).toHaveBeenCalledTimes(2)
        expect(logs.warnings()).toHaveLength(1)

        // Second backoff: 2000 * 0.75 = 1500ms.
        now += 1_499
        await tick()
        expect(recorder.recordAcquired).toHaveBeenCalledTimes(2)
        now += 1
        await tick()
        expect(recorder.recordAcquired).toHaveBeenCalledTimes(3)
        expect(logs.warnings()).toHaveLength(1)

        // Third backoff caps at max 2000: 2000 * 0.75 = 1500ms.
        now += 1_499
        await tick()
        expect(recorder.recordAcquired).toHaveBeenCalledTimes(3)
        now += 1
        recorder.recordAcquired.mockResolvedValue(undefined)
        await tick()
        expect(recorder.recordAcquired).toHaveBeenCalledTimes(4)

        const recoveries = logs
            .infos()
            .filter((entry) => entry.message.includes('recovered'))
        expect(recoveries).toHaveLength(1)
        expect(recoveries[0]?.message).toContain('2 suppressed')

        // Success clears the state: the next tick renews immediately.
        await tick()
        expect(recorder.recordRenewed).toHaveBeenCalledTimes(1)
    })

    it('logs a fresh warning when the failure cause changes', async () => {
        let now = 0
        let currentFailure = new Error(
            'relation "control_plane_leases" does not exist'
        )
        const logs = captureLogs()
        const recorder = recordingRecorder()
        recorder.recordAcquired.mockImplementation(() =>
            Promise.reject(currentFailure)
        )
        const { client } = fakePool(true)
        const service = new ControlPlaneLeaderService.live(
            client as never,
            recorder,
            {
                now: () => now,
                random: () => 0.5,
                baseBackoffMs: 1_000,
                maxBackoffMs: 10_000,
            }
        )
        const tick = () =>
            Effect.runPromise(
                service.tryAcquire().pipe(Effect.provide(logs.layer))
            )

        await tick()
        expect(logs.warnings()).toHaveLength(1)

        now += 750
        currentFailure = new Error(
            'canceling statement due to statement timeout'
        )
        await tick()
        expect(recorder.recordAcquired).toHaveBeenCalledTimes(2)
        expect(logs.warnings()).toHaveLength(2)
        expect(logs.warnings()[1]?.message).toContain(
            'canceling statement due to statement timeout'
        )

        // The new signature is now deduplicated too.
        now += 750
        await tick()
        expect(recorder.recordAcquired).toHaveBeenCalledTimes(3)
        expect(logs.warnings()).toHaveLength(2)
    })

    it('defers a missing lease store without warning spam and keeps leadership and pending acquire', async () => {
        let now = 0
        const logs = captureLogs()
        const recorder = recordingRecorder()
        recorder.recordAcquired.mockRejectedValue(
            new LeaseStoreNotReadyError()
        )
        const { client } = fakePool(true)
        const service = new ControlPlaneLeaderService.live(
            client as never,
            recorder,
            {
                now: () => now,
                random: () => 0.5,
                baseBackoffMs: 1_000,
                maxBackoffMs: 4_000,
            }
        )
        const tick = () =>
            Effect.runPromise(
                service.tryAcquire().pipe(Effect.provide(logs.layer))
            )
        const deferralInfos = () =>
            logs
                .infos()
                .filter((entry) => entry.message.includes('deferred'))

        await expect(tick()).resolves.toBe(true)
        expect(service.isLeader()).toBe(true)
        expect(service.epoch()).toBe(1)
        expect(recorder.recordAcquired).toHaveBeenCalledTimes(1)
        expect(logs.warnings()).toHaveLength(0)
        expect(deferralInfos()).toHaveLength(1)

        // Inside backoff: no write and no repeated deferral log; pending acquire remains.
        now += 749
        await expect(tick()).resolves.toBe(true)
        expect(service.isLeader()).toBe(true)
        expect(recorder.recordAcquired).toHaveBeenCalledTimes(1)
        expect(recorder.recordRenewed).not.toHaveBeenCalled()
        expect(logs.warnings()).toHaveLength(0)
        expect(deferralInfos()).toHaveLength(1)

        // After backoff the pending acquire retries, still deferred and quiet.
        now += 1
        await tick()
        expect(recorder.recordAcquired).toHaveBeenCalledTimes(2)
        expect(logs.warnings()).toHaveLength(0)
        expect(deferralInfos()).toHaveLength(1)

        // Once ready: the pending acquire records, clears state, and normal renewal resumes.
        recorder.recordAcquired.mockResolvedValue(undefined)
        now += 1_500
        await tick()
        expect(recorder.recordAcquired).toHaveBeenCalledTimes(3)
        expect(logs.warnings()).toHaveLength(0)
        expect(service.isLeader()).toBe(true)
        expect(service.epoch()).toBe(1)

        await tick()
        expect(recorder.recordRenewed).toHaveBeenCalledTimes(1)
        expect(recorder.recordAcquired).toHaveBeenCalledTimes(3)
    })

    it('heartbeat renews a live session, then drops a dead one', async () => {
        let alive = true
        const connection: FakeConnection = {
            release: vi.fn(),
            executeUnprepared: vi.fn((sql: string) => {
                if (sql === 'SELECT 1' && !alive)
                    return Effect.fail(new Error('connection lost'))
                if (sql.includes('pg_try_advisory_lock'))
                    return Effect.succeed([{ locked: true }])
                return Effect.succeed([])
            }),
        }
        const { client } = fakeClient({ connections: [connection] })
        const recorder = recordingRecorder()
        const service = new ControlPlaneLeaderService.live(
            client as never,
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
        expect(connection.release).toHaveBeenCalledTimes(1)

        // Nothing held: a heartbeat is an answer, not an error.
        await expect(Effect.runPromise(service.heartbeat())).resolves.toBe(
            false
        )
    })
})
