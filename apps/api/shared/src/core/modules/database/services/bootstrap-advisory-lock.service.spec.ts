import { Effect, Scope } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { BootstrapAdvisoryLockService } from './bootstrap-advisory-lock.service'

type FakeConnection = {
    readonly executeUnprepared: ReturnType<typeof vi.fn>
    readonly release: ReturnType<typeof vi.fn>
}

function connectionFor(locked: boolean, queryError?: Error): FakeConnection {
    return {
        release: vi.fn(),
        executeUnprepared: vi.fn((sql: string) =>
            queryError !== undefined
                ? Effect.fail(queryError)
                : Effect.succeed(
                      sql.includes('pg_try_advisory_lock')
                          ? [{ locked }]
                          : []
                  )
        ),
    }
}

/** A PgClient whose `reserve` leases one fake session per acquisition. */
function fakeClient(options: {
    locked?: boolean
    queryError?: Error
    reserveError?: Error
    connections?: FakeConnection[]
} = {}) {
    const pool = options.connections ?? []
    let next = 0
    const reserveCalls = vi.fn()
    const reserve = Effect.gen(function* () {
        reserveCalls()
        if (options.reserveError !== undefined) {
            return yield* Effect.fail(options.reserveError)
        }
        const scope = yield* Scope.Scope
        const connection =
            pool[next] ??
            connectionFor(options.locked ?? true, options.queryError)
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

/** A client with one session that answers `locked` for the try-lock. */
function fakePool(locked: boolean) {
    const connection = connectionFor(locked)
    const { client, reserveCalls } = fakeClient({
        connections: [connection],
    })
    return {
        client,
        reserveCalls,
        connection,
        service: new BootstrapAdvisoryLockService.live(client as never),
    }
}

describe('BootstrapAdvisoryLockService', () => {
    it('acquires the lock on a dedicated session connection', async () => {
        const { reserveCalls, connection, service } = fakePool(true)

        await expect(Effect.runPromise(service.acquire())).resolves.toBe(true)

        expect(reserveCalls).toHaveBeenCalledTimes(1)
        // Session-scoped lock: it must be a bigint-free two-int key, held on the
        // connection that will release it — never a pooled one-shot query.
        expect(connection.executeUnprepared).toHaveBeenCalledWith(
            expect.stringContaining('pg_try_advisory_lock($1, $2)'),
            [expect.any(Number), expect.any(Number)],
            undefined
        )

        // Already held: a second acquire is a no-op, not a second connection.
        await expect(Effect.runPromise(service.acquire())).resolves.toBe(true)
        expect(reserveCalls).toHaveBeenCalledTimes(1)
    })

    it('skips when another replica holds the lock', async () => {
        const { connection, service } = fakePool(false)

        await expect(Effect.runPromise(service.acquire())).resolves.toBe(false)

        // The connection is returned immediately; nothing is held.
        expect(connection.release).toHaveBeenCalledTimes(1)
        await Effect.runPromise(service.release())
        expect(connection.executeUnprepared).not.toHaveBeenCalledWith(
            expect.stringContaining('pg_advisory_unlock'),
            expect.anything(),
            undefined
        )
    })

    it('releases the same connection it locked', async () => {
        const { connection, service } = fakePool(true)

        await Effect.runPromise(service.acquire())
        await Effect.runPromise(service.release())

        expect(connection.executeUnprepared).toHaveBeenLastCalledWith(
            expect.stringContaining('pg_advisory_unlock($1, $2)'),
            [expect.any(Number), expect.any(Number)],
            undefined
        )
        expect(connection.release).toHaveBeenCalledTimes(1)

        // Idempotent: a second release must not unlock a connection that is gone.
        await Effect.runPromise(service.release())
        expect(connection.release).toHaveBeenCalledTimes(1)
    })

    it('releases on scope teardown', async () => {
        const { connection, service } = fakePool(true)

        await Effect.runPromise(service.acquire())
        await Effect.runPromise(service.onModuleDestroy())

        expect(connection.executeUnprepared).toHaveBeenCalledWith(
            expect.stringContaining('pg_advisory_unlock'),
            expect.anything(),
            undefined
        )
        expect(connection.release).toHaveBeenCalledTimes(1)
    })

    it('hands the connection back when the lock query itself fails', async () => {
        const connection = connectionFor(true, new Error('boom'))
        const { client } = fakeClient({ connections: [connection] })
        const service = new BootstrapAdvisoryLockService.live(client as never)

        const failure = await Effect.runPromise(Effect.flip(service.acquire()))
        expect(failure._tag).toBe('AdvisoryLockFailed')
        expect((failure.cause as Error).message).toBe('boom')
        expect(connection.release).toHaveBeenCalledTimes(1)
    })

    it('maps a reservation failure to AdvisoryLockFailed', async () => {
        const { client } = fakeClient({
            reserveError: new Error('pool exhausted'),
        })
        const service = new BootstrapAdvisoryLockService.live(client as never)

        const failure = await Effect.runPromise(Effect.flip(service.acquire()))
        expect(failure._tag).toBe('AdvisoryLockFailed')
        expect((failure.cause as Error).message).toBe('pool exhausted')
    })
})
