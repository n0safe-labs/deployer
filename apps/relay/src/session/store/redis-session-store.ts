import { Effect } from 'effect'
import Redis from 'ioredis'

import type { SessionStoreShape } from './session-store'
import type {
    RelaySessionRecord,
    RelaySessionStorePatch,
} from './session.types'

const PREFIX = 'deployer:relay:session:'
const INDEX_PREFIX = 'deployer:relay:index:'
const ALL_SESSIONS = 'deployer:relay:sessions'

const keyOf = (id: string) => `${PREFIX}${id}`
const idemKey = (value: string) => `${INDEX_PREFIX}idem:${value}`
const tunnelKey = (value: string) => `${INDEX_PREFIX}tunnel:${value}`
const cookieKey = (value: string) => `${INDEX_PREFIX}cookie:${value}`

/**
 * Redis-backed session store for a hosted relay. Sessions are disposable and
 * TTL-bound; Redis is the single store (no Postgres schema/migrations).
 */
export class RedisSessionStore implements SessionStoreShape {
    constructor(private readonly redis: Redis) {}

    create(record: RelaySessionRecord): Effect.Effect<boolean> {
        return Effect.tryPromise({
            try: async () => {
                const result = await this.redis.set(
                    keyOf(record.id),
                    JSON.stringify(record),
                    'PX',
                    ttlMs(record),
                    'NX'
                )
                if (result !== 'OK') return false
                await this.redis.sadd(ALL_SESSIONS, record.id)
                await this.index(record)
                return true
            },
            catch: (cause) => cause,
        }).pipe(Effect.catch(() => Effect.succeed(false)))
    }

    get(sessionId: string): Effect.Effect<RelaySessionRecord | null> {
        return Effect.tryPromise({
            try: async () => {
                const raw = await this.redis.get(keyOf(sessionId))
                return raw === null ? null : parse(raw)
            },
            catch: (cause) => cause,
        }).pipe(Effect.catch(() => Effect.succeed(null)))
    }

    update(
        sessionId: string,
        patch: RelaySessionStorePatch
    ): Effect.Effect<RelaySessionRecord | null> {
        return Effect.gen({ self: this }, function* () {
            const current = yield* this.get(sessionId)
            if (current === null) return null
            const next: RelaySessionRecord = {
                ...current,
                ...patch,
                updatedAt: patch.updatedAt ?? Date.now(),
            }
            yield* this.removeIndex(current)
            const ok = yield* Effect.tryPromise({
                try: async () => {
                    await this.redis.set(
                        keyOf(sessionId),
                        JSON.stringify(next),
                        'PX',
                        ttlMs(next)
                    )
                    await this.index(next)
                    return true
                },
                catch: (cause) => cause,
            }).pipe(Effect.catch(() => Effect.succeed(false)))
            return ok ? next : null
        })
    }

    delete(sessionId: string): Effect.Effect<void> {
        return Effect.gen({ self: this }, function* () {
            const current = yield* this.get(sessionId)
            if (current !== null) yield* this.removeIndex(current)
            yield* Effect.tryPromise({
                try: async () => {
                    await this.redis.del(keyOf(sessionId))
                    await this.redis.srem(ALL_SESSIONS, sessionId)
                },
                catch: (cause) => cause,
            }).pipe(Effect.catch(() => Effect.void))
        })
    }

    findByIdempotencyKey(
        idempotencyKey: string
    ): Effect.Effect<RelaySessionRecord | null> {
        return this.findIndexed(idemKey(idempotencyKey))
    }

    findByTunnelHash(
        tunnelHash: string
    ): Effect.Effect<RelaySessionRecord | null> {
        return this.findIndexed(tunnelKey(tunnelHash))
    }

    findByCookieHash(
        cookieHash: string
    ): Effect.Effect<RelaySessionRecord | null> {
        return this.findIndexed(cookieKey(cookieHash))
    }

    list(): Effect.Effect<readonly RelaySessionRecord[]> {
        return Effect.tryPromise({
            try: async () => {
                const ids = await this.redis.smembers(ALL_SESSIONS)
                if (ids.length === 0) return []
                const raw = await this.redis.mget(ids.map(keyOf))
                return raw
                    .filter((value): value is string => value !== null)
                    .map(parse)
            },
            catch: (cause) => cause,
        }).pipe(Effect.catch(() => Effect.succeed([])))
    }

    private findIndexed(key: string): Effect.Effect<RelaySessionRecord | null> {
        return Effect.gen({ self: this }, function* () {
            const id = yield* Effect.tryPromise({
                try: () => this.redis.get(key),
                catch: (cause) => cause,
            }).pipe(Effect.catch(() => Effect.succeed(null)))
            return id === null ? null : yield* this.get(id)
        })
    }

    private index(record: RelaySessionRecord): Promise<unknown> {
        return Promise.all([
            this.redis.set(
                idemKey(record.idempotencyKey),
                record.id,
                'PX',
                ttlMs(record)
            ),
            this.redis.set(
                tunnelKey(record.tunnelHash),
                record.id,
                'PX',
                ttlMs(record)
            ),
            record.browserCookieHash === null
                ? Promise.resolve()
                : this.redis.set(
                      cookieKey(record.browserCookieHash),
                      record.id,
                      'PX',
                      ttlMs(record)
                  ),
        ])
    }

    private removeIndex(record: RelaySessionRecord): Effect.Effect<void> {
        return Effect.tryPromise({
            try: () =>
                this.redis.del(
                    idemKey(record.idempotencyKey),
                    tunnelKey(record.tunnelHash),
                    ...(record.browserCookieHash === null
                        ? []
                        : [cookieKey(record.browserCookieHash)])
                ),
            catch: (cause) => cause,
        }).pipe(Effect.catch(() => Effect.void))
    }
}

function parse(raw: string): RelaySessionRecord {
    return JSON.parse(raw) as RelaySessionRecord
}

function ttlMs(record: RelaySessionRecord): number {
    return Math.max(1_000, record.expiresAt - Date.now() + 60_000)
}
