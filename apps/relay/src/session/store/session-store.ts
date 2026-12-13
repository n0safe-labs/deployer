import { Context, Effect } from 'effect'

import type {
    RelaySessionRecord,
    RelaySessionStorePatch,
} from './session.types'

/**
 * The SessionStore port. The in-memory implementation is the standalone/local
 * store; a Redis implementation can later replace it without touching the
 * session service. Methods are Effects so that implementation can use async
 * primitives without changing the call sites.
 */
export type SessionStoreShape = {
    readonly create: (record: RelaySessionRecord) => Effect.Effect<boolean>
    readonly get: (
        sessionId: string
    ) => Effect.Effect<RelaySessionRecord | null>
    readonly update: (
        sessionId: string,
        patch: RelaySessionStorePatch
    ) => Effect.Effect<RelaySessionRecord | null>
    readonly delete: (sessionId: string) => Effect.Effect<void>
    readonly findByIdempotencyKey: (
        idempotencyKey: string
    ) => Effect.Effect<RelaySessionRecord | null>
    readonly findByTunnelHash: (
        tunnelHash: string
    ) => Effect.Effect<RelaySessionRecord | null>
    readonly findByCookieHash: (
        cookieHash: string
    ) => Effect.Effect<RelaySessionRecord | null>
    readonly list: () => Effect.Effect<readonly RelaySessionRecord[]>
}

export class SessionStore extends Context.Service<
    SessionStore,
    SessionStoreShape
>()('relay/SessionStore') {
    static readonly live = class MemorySessionStore implements SessionStoreShape {
        private readonly records = new Map<string, RelaySessionRecord>()

        create(record: RelaySessionRecord): Effect.Effect<boolean> {
            return Effect.sync(() => {
                if (this.records.has(record.id)) return false
                this.records.set(record.id, { ...record })
                return true
            })
        }

        get(sessionId: string): Effect.Effect<RelaySessionRecord | null> {
            return Effect.sync(() => {
                const record = this.records.get(sessionId)
                return record === undefined ? null : { ...record }
            })
        }

        update(
            sessionId: string,
            patch: RelaySessionStorePatch
        ): Effect.Effect<RelaySessionRecord | null> {
            return Effect.sync(() => {
                const current = this.records.get(sessionId)
                if (current === undefined) return null
                const next: RelaySessionRecord = {
                    ...current,
                    ...patch,
                    updatedAt: patch.updatedAt ?? Date.now(),
                }
                this.records.set(sessionId, next)
                return { ...next }
            })
        }

        delete(sessionId: string): Effect.Effect<void> {
            return Effect.sync(() => {
                this.records.delete(sessionId)
            })
        }

        findByIdempotencyKey(
            idempotencyKey: string
        ): Effect.Effect<RelaySessionRecord | null> {
            return Effect.sync(() => {
                for (const record of this.records.values()) {
                    if (record.idempotencyKey === idempotencyKey) {
                        return { ...record }
                    }
                }
                return null
            })
        }

        findByTunnelHash(
            tunnelHash: string
        ): Effect.Effect<RelaySessionRecord | null> {
            return Effect.sync(() => {
                for (const record of this.records.values()) {
                    if (record.tunnelHash === tunnelHash) {
                        return { ...record }
                    }
                }
                return null
            })
        }

        findByCookieHash(
            cookieHash: string
        ): Effect.Effect<RelaySessionRecord | null> {
            return Effect.sync(() => {
                for (const record of this.records.values()) {
                    if (record.browserCookieHash === cookieHash) {
                        return { ...record }
                    }
                }
                return null
            })
        }

        list(): Effect.Effect<readonly RelaySessionRecord[]> {
            return Effect.sync(() =>
                [...this.records.values()].map((record) => ({ ...record }))
            )
        }
    }
}
