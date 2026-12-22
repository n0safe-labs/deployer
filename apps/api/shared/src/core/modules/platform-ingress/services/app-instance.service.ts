/**
 * AppInstanceService — identity layer for deployer web app installations.
 *
 * Tokens are opaque (32 random bytes, base64url). Only the SHA-256 hash is stored. The raw token is returned exactly once at
 * registration/rotation. Tokens carry a 30-day expiry, a generation, validated claims and a revocation timestamp;
 * heartbeats keep active instances fresh and reactivate stale ones. Expired, revoked, stale (unless explicitly allowed
 * for heartbeat reactivation) or malformed-claims tokens fail closed with typed reasons.
 */

import { randomBytes, createHash } from 'node:crypto'

import { and, eq, gt, inArray, isNull, lt, ne, sql } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import {
    APP_INSTANCE_HEARTBEAT_SCOPE,
    DEFAULT_APP_INSTANCE_TOKEN_CLAIMS,
    appInstances,
    appInstanceTokenClaimsSchema,
    type AppInstanceEntity,
    type AppInstanceTokenClaims,
} from '@deployer/schema/global/platform/app-instance'

import { StorageFailure, type DatabasePort } from '../../database/storage'

/** Instances without a heartbeat for this long become stale. */
export const STALE_AFTER_MS = 30 * 60 * 1000
/** How long a minted/rotated app-instance token stays valid. */
export const APP_INSTANCE_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000
/** Stale instances older than this are auto-revoked by the sweeper. */
const AUTO_REVOKE_AFTER_MS = 7 * 24 * 60 * 60 * 1000

export type AppInstanceRow = typeof appInstances.$inferSelect
export type AppInstanceKind = AppInstanceRow['kind']
export type AppInstanceStatus = AppInstanceRow['status']

export type MintedToken = {
    instanceId: string
    /** Raw token — handed to the caller once, never persisted in clear. */
    appToken: string
    expiresAt: Date
    tokenGeneration: number
}

export type AppInstanceVerificationFailureReason =
    | 'unknown'
    | 'revoked'
    | 'expired'
    | 'stale'
    | 'invalid_claims'
    | 'scope_missing'

export type AppInstanceVerificationResult =
    | {
          readonly ok: true
          readonly instance: AppInstanceEntity
          readonly claims: AppInstanceTokenClaims
      }
    | {
          readonly ok: false
          readonly reason: AppInstanceVerificationFailureReason
      }

export type AppInstanceVerifyOptions = {
    /** The token claim scope the caller requires (e.g. `app-instance:heartbeat`). */
    readonly requiredScope?: string
    /** Allow a stale instance to authenticate so the heartbeat route can reactivate it. */
    readonly allowStale?: boolean
    readonly now?: Date
}

export type AppInstanceServiceShape = {
    /** Create an instance and mint its one-time token. */
    readonly create: (input: {
        label: string
        kind: 'managed' | 'external'
        createdByUserId?: string | null
        now?: Date
    }) => Effect.Effect<MintedToken, StorageFailure>
    /** Detailed verification with typed refusal reasons (fail-closed). */
    readonly verifyToken: (
        rawToken: string,
        options?: AppInstanceVerifyOptions
    ) => Effect.Effect<AppInstanceVerificationResult, StorageFailure>
    /** The instance for a raw token when it is active (and unexpired); null otherwise. */
    readonly verifyByToken: (
        rawToken: string,
        options?: AppInstanceVerifyOptions
    ) => Effect.Effect<AppInstanceEntity | null, StorageFailure>
    /** Bump `lastSeenAt` and reactivate a stale instance; null when revoked, expired or unknown. */
    readonly heartbeat: (
        rawToken: string,
        now?: Date
    ) => Effect.Effect<Date | null, StorageFailure>
    /** Rotate the token: replace the hash, bump generation and expiry; old token invalid immediately. */
    readonly rotate: (
        instanceId: string,
        now?: Date
    ) => Effect.Effect<MintedToken | null, StorageFailure>
    /** Every instance (admin surface); token hashes are never exposed by the callers. */
    readonly list: () => Effect.Effect<AppInstanceEntity[], StorageFailure>
    /** Revoke by id; idempotent. True when a live instance was revoked. */
    readonly revoke: (
        instanceId: string,
        now?: Date
    ) => Effect.Effect<boolean, StorageFailure>
    /** Mark silent instances stale and auto-revoke long-dead ones (sets revoked_at). Called periodically. */
    readonly sweepStale: (now?: Date) => Effect.Effect<void, StorageFailure>
    /** The managed instance (spawned by this API), if any. */
    readonly findManaged: () => Effect.Effect<
        AppInstanceEntity | null,
        StorageFailure
    >
}

export type AppInstanceStore = {
    readonly insert: (input: {
        readonly label: string
        readonly kind: AppInstanceKind
        readonly tokenHash: string
        readonly createdByUserId: string | null
        readonly expiresAt: Date
        readonly tokenGeneration: number
        readonly claims: AppInstanceTokenClaims
        readonly now: Date
    }) => Promise<AppInstanceRow>
    readonly findByTokenHash: (
        tokenHash: string
    ) => Promise<AppInstanceRow | null>
    readonly findById: (instanceId: string) => Promise<AppInstanceRow | null>
    readonly list: () => Promise<AppInstanceRow[]>
    readonly heartbeat: (input: {
        readonly tokenHash: string
        readonly now: Date
    }) => Promise<Date | null>
    readonly rotate: (input: {
        readonly instanceId: string
        readonly tokenHash: string
        readonly expiresAt: Date
        readonly now: Date
    }) => Promise<AppInstanceRow | null>
    readonly revoke: (input: {
        readonly instanceId: string
        readonly now: Date
    }) => Promise<boolean>
    readonly sweepStale: (input: {
        readonly now: Date
        readonly staleBefore: Date
        readonly autoRevokeBefore: Date
    }) => Promise<void>
    readonly findManaged: () => Promise<AppInstanceRow | null>
}

export type AppInstanceServiceOptions = {
    /** Injectable clock for deterministic lifecycle tests. */
    readonly now?: () => Date
    /** In-memory store for specs; production uses the Drizzle store over the global database. */
    readonly store?: AppInstanceStore
}

const hash = (rawToken: string): string =>
    createHash('sha256').update(rawToken).digest('hex')

const runStore = <A>(
    operation: () => Promise<A>
): Effect.Effect<A, StorageFailure> =>
    Effect.tryPromise({
        try: async (signal) => {
            signal.throwIfAborted()
            const result = await operation()
            signal.throwIfAborted()
            return result
        },
        catch: (cause) => new StorageFailure({ cause }),
    })

/** Decide a token's fate from its persisted row and the caller's requirements. Pure; never throws. */
export function evaluateAppInstanceToken(
    row: AppInstanceRow | null,
    options: {
        readonly now: Date
        readonly requiredScope?: string
        readonly allowStale?: boolean
    }
): AppInstanceVerificationResult {
    if (row === null) return { ok: false, reason: 'unknown' }
    if (row.status === 'revoked' || row.revokedAt !== null) {
        return { ok: false, reason: 'revoked' }
    }
    if (
        !(row.expiresAt instanceof Date) ||
        Number.isNaN(row.expiresAt.getTime()) ||
        row.expiresAt.getTime() <= options.now.getTime()
    ) {
        return { ok: false, reason: 'expired' }
    }
    if (row.status === 'stale' && options.allowStale !== true) {
        return { ok: false, reason: 'stale' }
    }
    if (!['active', 'stale'].includes(row.status)) {
        return { ok: false, reason: 'unknown' }
    }
    const parsed = appInstanceTokenClaimsSchema.safeParse(row.claims)
    if (!parsed.success) {
        return { ok: false, reason: 'invalid_claims' }
    }
    if (
        options.requiredScope !== undefined &&
        !parsed.data.scopes.includes(options.requiredScope)
    ) {
        return { ok: false, reason: 'scope_missing' }
    }
    return { ok: true, instance: row, claims: parsed.data }
}

/** Default Drizzle store over the global database port. */
function drizzleStore(
    database: Context.Service.Shape<typeof DatabasePort>
): AppInstanceStore {
    const db = database.db
    return {
        async insert(input) {
            const [row] = await db
                .insert(appInstances)
                .values({
                    label: input.label,
                    kind: input.kind,
                    tokenHash: input.tokenHash,
                    status: 'active',
                    createdByUserId: input.createdByUserId,
                    lastSeenAt: input.now,
                    expiresAt: input.expiresAt,
                    tokenGeneration: input.tokenGeneration,
                    claims: input.claims,
                    createdAt: input.now,
                    updatedAt: input.now,
                })
                .returning()
            if (row === undefined) {
                throw new Error('app instance insert returned no row')
            }
            return row
        },
        async findByTokenHash(tokenHash) {
            const [row] = await db
                .select()
                .from(appInstances)
                .where(eq(appInstances.tokenHash, tokenHash))
                .limit(1)
            return row ?? null
        },
        async findById(instanceId) {
            const [row] = await db
                .select()
                .from(appInstances)
                .where(eq(appInstances.id, instanceId))
                .limit(1)
            return row ?? null
        },
        async list() {
            return db.select().from(appInstances)
        },
        async heartbeat(input) {
            const [row] = await db
                .update(appInstances)
                .set({
                    lastSeenAt: input.now,
                    status: 'active',
                    updatedAt: input.now,
                })
                .where(
                    and(
                        eq(appInstances.tokenHash, input.tokenHash),
                        inArray(appInstances.status, ['active', 'stale']),
                        isNull(appInstances.revokedAt),
                        gt(appInstances.expiresAt, input.now)
                    )
                )
                .returning({ lastSeenAt: appInstances.lastSeenAt })
            return row?.lastSeenAt ?? null
        },
        async rotate(input) {
            const [row] = await db
                .update(appInstances)
                .set({
                    tokenHash: input.tokenHash,
                    tokenGeneration: sql`${appInstances.tokenGeneration} + 1`,
                    expiresAt: input.expiresAt,
                    status: 'active',
                    updatedAt: input.now,
                })
                .where(
                    and(
                        eq(appInstances.id, input.instanceId),
                        ne(appInstances.status, 'revoked'),
                        isNull(appInstances.revokedAt)
                    )
                )
                .returning()
            return row ?? null
        },
        async revoke(input) {
            const [row] = await db
                .update(appInstances)
                .set({
                    status: 'revoked',
                    revokedAt: input.now,
                    updatedAt: input.now,
                })
                .where(
                    and(
                        eq(appInstances.id, input.instanceId),
                        ne(appInstances.status, 'revoked')
                    )
                )
                .returning({ id: appInstances.id })
            return row !== undefined
        },
        async sweepStale(input) {
            await db
                .update(appInstances)
                .set({ status: 'stale', updatedAt: input.now })
                .where(
                    and(
                        eq(appInstances.status, 'active'),
                        lt(appInstances.lastSeenAt, input.staleBefore)
                    )
                )
            await db
                .update(appInstances)
                .set({
                    status: 'revoked',
                    revokedAt: input.now,
                    updatedAt: input.now,
                })
                .where(
                    and(
                        eq(appInstances.status, 'stale'),
                        lt(appInstances.updatedAt, input.autoRevokeBefore)
                    )
                )
        },
        async findManaged() {
            const [row] = await db
                .select()
                .from(appInstances)
                .where(
                    and(
                        eq(appInstances.kind, 'managed'),
                        eq(appInstances.status, 'active')
                    )
                )
                .limit(1)
            return row ?? null
        },
    }
}

export class AppInstanceService extends Context.Service<
    AppInstanceService,
    AppInstanceServiceShape
>()('shared/AppInstanceService') {
    /** The database is a constructor argument: the module builds it over the global `DatabasePort`. */
    static readonly live = class AppInstanceServiceImpl implements AppInstanceServiceShape {
        private readonly now: () => Date
        private readonly store: AppInstanceStore

        constructor(
            database: Context.Service.Shape<typeof DatabasePort>,
            options: AppInstanceServiceOptions = {}
        ) {
            this.now = options.now ?? (() => new Date())
            this.store = options.store ?? drizzleStore(database)
        }

        create(
            input: Parameters<AppInstanceServiceShape['create']>[0]
        ): ReturnType<AppInstanceServiceShape['create']> {
            return Effect.gen({ self: this }, function* () {
                const now = input.now ?? this.now()
                const raw = randomBytes(32).toString('base64url')
                const expiresAt = new Date(
                    now.getTime() + APP_INSTANCE_TOKEN_TTL_MS
                )
                const claims: AppInstanceTokenClaims = {
                    kind: DEFAULT_APP_INSTANCE_TOKEN_CLAIMS.kind,
                    scopes: [...DEFAULT_APP_INSTANCE_TOKEN_CLAIMS.scopes],
                }
                const row = yield* runStore(() =>
                    this.store.insert({
                        label: input.label,
                        kind: input.kind,
                        tokenHash: hash(raw),
                        createdByUserId: input.createdByUserId ?? null,
                        expiresAt,
                        tokenGeneration: 1,
                        claims,
                        now,
                    })
                )
                yield* Effect.logInfo(
                    `Created ${input.kind} app instance "${input.label}" (${row.id})`
                )
                return {
                    instanceId: row.id,
                    appToken: raw,
                    expiresAt: row.expiresAt,
                    tokenGeneration: row.tokenGeneration,
                }
            })
        }

        verifyToken(
            rawToken: string,
            options: AppInstanceVerifyOptions = {}
        ): ReturnType<AppInstanceServiceShape['verifyToken']> {
            return Effect.gen({ self: this }, function* () {
                const now = options.now ?? this.now()
                const requiredScope =
                    options.requiredScope ?? APP_INSTANCE_HEARTBEAT_SCOPE
                const row = yield* runStore(() =>
                    this.store.findByTokenHash(hash(rawToken))
                )
                return evaluateAppInstanceToken(row, {
                    now,
                    requiredScope,
                    ...(options.allowStale === undefined
                        ? {}
                        : { allowStale: options.allowStale }),
                })
            })
        }

        verifyByToken(
            rawToken: string,
            options: AppInstanceVerifyOptions = {}
        ): ReturnType<AppInstanceServiceShape['verifyByToken']> {
            return this.verifyToken(rawToken, options).pipe(
                Effect.map((result) => (result.ok ? result.instance : null))
            )
        }

        heartbeat(
            rawToken: string,
            now?: Date
        ): ReturnType<AppInstanceServiceShape['heartbeat']> {
            return Effect.gen({ self: this }, function* () {
                return yield* runStore(() =>
                    this.store.heartbeat({
                        tokenHash: hash(rawToken),
                        now: now ?? this.now(),
                    })
                )
            })
        }

        rotate(
            instanceId: string,
            now?: Date
        ): ReturnType<AppInstanceServiceShape['rotate']> {
            return Effect.gen({ self: this }, function* () {
                const at = now ?? this.now()
                const raw = randomBytes(32).toString('base64url')
                const expiresAt = new Date(
                    at.getTime() + APP_INSTANCE_TOKEN_TTL_MS
                )
                const row = yield* runStore(() =>
                    this.store.rotate({
                        instanceId,
                        tokenHash: hash(raw),
                        expiresAt,
                        now: at,
                    })
                )
                if (row === null) return null
                return {
                    instanceId: row.id,
                    appToken: raw,
                    expiresAt: row.expiresAt,
                    tokenGeneration: row.tokenGeneration,
                }
            })
        }

        list(): ReturnType<AppInstanceServiceShape['list']> {
            return runStore(() => this.store.list())
        }

        revoke(
            instanceId: string,
            now?: Date
        ): ReturnType<AppInstanceServiceShape['revoke']> {
            return Effect.gen({ self: this }, function* () {
                const revoked = yield* runStore(() =>
                    this.store.revoke({
                        instanceId,
                        now: now ?? this.now(),
                    })
                )
                if (revoked) {
                    yield* Effect.logWarning(
                        `Revoked app instance ${instanceId}`
                    )
                }
                return revoked
            })
        }

        sweepStale(
            now?: Date
        ): ReturnType<AppInstanceServiceShape['sweepStale']> {
            return Effect.gen({ self: this }, function* () {
                const at = now ?? this.now()
                yield* runStore(() =>
                    this.store.sweepStale({
                        now: at,
                        staleBefore: new Date(at.getTime() - STALE_AFTER_MS),
                        autoRevokeBefore: new Date(
                            at.getTime() - AUTO_REVOKE_AFTER_MS
                        ),
                    })
                )
            })
        }

        findManaged(): ReturnType<AppInstanceServiceShape['findManaged']> {
            return runStore(() => this.store.findManaged())
        }
    }
}

export { APP_INSTANCE_HEARTBEAT_SCOPE }
