/**
 * AppInstanceService — identity layer for deployer web app installations.
 *
 * Tokens are opaque (32 random bytes, base64url). Only the SHA-256 hash is stored. The raw token is returned exactly once at
 * registration/provisioning. Heartbeats keep instances "active"; stale/revoked instances fail gateway verification immediately.
 */

import { randomBytes, createHash } from 'node:crypto'

import { Context, Effect } from 'effect'

import type {
    AppInstanceRow,
    PlatformControlStoreShape,
} from '../../platform-control/platform-control.store'
import type { StorageFailure } from '../../database/storage'

/** Instances without a heartbeat for this long become stale. */
export const STALE_AFTER_MS = 30 * 60 * 1000

export type MintedToken = {
    instanceId: string
    /** Raw token — handed to the caller once, never persisted in clear. */
    appToken: string
}

export type AppInstanceServiceShape = {
    /** Create an instance and mint its one-time token. */
    readonly create: (input: {
        label: string
        kind: 'managed' | 'external'
        createdByUserId?: string | null
    }) => Effect.Effect<MintedToken, StorageFailure>
    /** The instance for a raw token when it is active; null when unknown, revoked or stale-expired (gateway enforcement). */
    readonly verifyByToken: (
        rawToken: string
    ) => Effect.Effect<AppInstanceRow | null, StorageFailure>
    /** Bump `lastSeenAt` and reactivate a stale instance; null when revoked or unknown. */
    readonly heartbeat: (
        rawToken: string
    ) => Effect.Effect<Date | null, StorageFailure>
    /** Every instance (admin surface); token hashes are never exposed by the callers. */
    readonly list: () => Effect.Effect<AppInstanceRow[], StorageFailure>
    /** Revoke by id; idempotent. True when a live instance was revoked. */
    readonly revoke: (
        instanceId: string
    ) => Effect.Effect<boolean, StorageFailure>
    /** Mark silent instances stale and auto-revoke long-dead ones. Called periodically. */
    readonly sweepStale: (now?: Date) => Effect.Effect<void, StorageFailure>
    /** The managed instance (spawned by this API), if any. */
    readonly findManaged: () => Effect.Effect<
        AppInstanceRow | null,
        StorageFailure
    >
}

const hash = (rawToken: string): string =>
    createHash('sha256').update(rawToken).digest('hex')

type AppInstanceEntityLike = {
    id: string
    label: string
    kind: 'managed' | 'external'
    status: 'active' | 'stale' | 'revoked'
    createdByUserId: string | null
    lastSeenAt: Date
    createdAt: Date
    updatedAt: Date
}

/** Keep token hashes out of every returned row. */
const toEntity = (row: AppInstanceEntityLike): AppInstanceRow => ({
    id: row.id,
    label: row.label,
    kind: row.kind,
    status: row.status,
    createdByUserId: row.createdByUserId,
    lastSeenAt: row.lastSeenAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
})

export class AppInstanceService extends Context.Service<
    AppInstanceService,
    AppInstanceServiceShape
>()('shared/AppInstanceService') {
    /** The platform-control store is a constructor argument: the module builds it over `PlatformControlStore`. */
    static readonly live = class AppInstanceServiceImpl implements AppInstanceServiceShape {
        constructor(private readonly platform: PlatformControlStoreShape) {}

        create(
            input: Parameters<AppInstanceServiceShape['create']>[0]
        ): ReturnType<AppInstanceServiceShape['create']> {
            return Effect.gen({ self: this }, function* () {
                const raw = randomBytes(32).toString('base64url')
                const tokenHash = hash(raw)
                const row = yield* this.platform.createAppInstance({
                    label: input.label,
                    kind: input.kind,
                    tokenHash,
                    status: 'active',
                    createdByUserId: input.createdByUserId ?? null,
                })
                yield* Effect.logInfo(
                    `Created ${input.kind} app instance "${input.label}" (${row.id})`
                )
                return { instanceId: row.id, appToken: raw }
            })
        }

        verifyByToken(
            rawToken: string
        ): ReturnType<AppInstanceServiceShape['verifyByToken']> {
            return Effect.gen({ self: this }, function* () {
                const tokenHash = hash(rawToken)
                const row = yield* this.platform.findAppInstanceByTokenHash(
                    tokenHash
                )
                return row?.status === 'active' ? toEntity(row) : null
            })
        }

        heartbeat(
            rawToken: string
        ): ReturnType<AppInstanceServiceShape['heartbeat']> {
            return Effect.gen({ self: this }, function* () {
                const tokenHash = hash(rawToken)
                return yield* this.platform.heartbeatAppInstance({
                    tokenHash,
                })
            })
        }

        list(): ReturnType<AppInstanceServiceShape['list']> {
            return Effect.gen({ self: this }, function* () {
                const rows = yield* this.platform.listAppInstances()
                return rows.map(toEntity)
            })
        }

        revoke(
            instanceId: string
        ): ReturnType<AppInstanceServiceShape['revoke']> {
            return Effect.gen({ self: this }, function* () {
                const revoked =
                    yield* this.platform.revokeAppInstance(instanceId)
                if (!revoked) return false
                yield* Effect.logWarning(`Revoked app instance ${instanceId}`)
                return true
            })
        }

        sweepStale(
            now: Date = new Date()
        ): ReturnType<AppInstanceServiceShape['sweepStale']> {
            return Effect.gen({ self: this }, function* () {
                yield* this.platform.sweepStaleAppInstances(now)
            })
        }

        findManaged(): ReturnType<AppInstanceServiceShape['findManaged']> {
            return Effect.gen({ self: this }, function* () {
                const row = yield* this.platform.findManagedAppInstance()
                return row === null ? null : toEntity(row)
            })
        }
    }
}
