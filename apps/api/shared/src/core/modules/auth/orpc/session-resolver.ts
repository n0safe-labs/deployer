import { createHash } from 'node:crypto'

import { and, eq, inArray } from 'drizzle-orm'
import { Context, Data, Effect } from 'effect'

import { apiKeyFromHeaders } from '@deployer/auth/server'
import {
    apikey,
    roles,
    user,
} from '@deployer/nest-schema/global/identity/index'

import type { GlobalDatabase } from '../../database/global/global-database.service'
import type { UserSession } from './auth-utils'
import type { Auth } from '../../../../auth'

/** Better Auth could not answer; the caller treats it as "no session" and logs it. */
export class SessionLookupFailed extends Data.TaggedError(
    'SessionLookupFailed'
)<{
    readonly cause: unknown
}> {}

export type SessionResolverShape = {
    /** The caller's session from the request headers, or null when there is none. Better Auth does the check. */
    readonly resolve: (
        headers: Headers
    ) => Effect.Effect<UserSession | null, SessionLookupFailed>
}

/** The digest Better Auth's api-key plugin stores (`base64url(sha256(key))`, no padding). */
function digestKey(key: string): string {
    return createHash('sha256').update(key, 'utf8').digest('base64url')
}

/** The capability ceiling a key was minted with, or null for a row that predates ceilings. */
function credentialRoleOf(metadata: unknown): string | null {
    if (metadata === null || metadata === undefined) return null
    let value: unknown = metadata
    if (typeof metadata === 'string') {
        try {
            value = JSON.parse(metadata)
        } catch {
            return null
        }
    }
    if (typeof value !== 'object' || value === null) return null
    if (!('credentialRole' in value)) return null
    const role = value.credentialRole
    return typeof role === 'string' && role.length > 0 ? role : null
}

/**
 * Tag and contract: how a request's session is found.
 *
 * Better Auth answers cookie sessions (`SessionResolver.live`). An API key is NOT a session: the plugin used to mock one
 * for the owner, which made every key a full account (`AUDIT` P0-5). A key is resolved here instead, and resolves to the
 * owner RESTRICTED to the credential role it was minted with — the same role the access gate already checks, so the
 * ceiling is enforced everywhere without a second authorization path.
 */
export class SessionResolver extends Context.Service<
    SessionResolver,
    SessionResolverShape
>()('auth/SessionResolver') {
    static readonly live = class SessionResolverImpl implements SessionResolverShape {
        constructor(
            private readonly auth: Auth,
            /** The global handle the scoped API-key lookup reads. Absent means keys cannot authenticate here. */
            private readonly db: GlobalDatabase | null = null
        ) {}

        resolve(headers: Headers): ReturnType<SessionResolverShape['resolve']> {
            const auth = this.auth
            const db = this.db
            return Effect.tryPromise({
                try: async (): Promise<UserSession | null> => {
                    const raw: unknown = await auth.api.getSession({
                        headers,
                        asResponse: false,
                    })
                    if (raw === null || typeof raw !== 'object') {
                        return db === null ? null : resolveApiKey(db, headers)
                    }

                    const response =
                        raw instanceof Response
                            ? raw
                            : 'response' in raw &&
                                raw.response instanceof Response
                              ? raw.response
                              : null
                    if (response !== null) {
                        return response.ok
                            ? ((await response
                                  .json()
                                  .catch(() => null)) as UserSession | null)
                            : null
                    }
                    return 'session' in raw && 'user' in raw
                        ? (raw as UserSession)
                        : null
                },
                catch: (cause) => new SessionLookupFailed({ cause }),
            })
        }
    }
}

/**
 * A `dk_…` key as the owner, capped to the key's credential role.
 *
 * Refused (null) when the key is unknown, disabled, expired, its owner is banned, or the ceiling no longer sits below the
 * owner's role — a downgraded account must not keep a wider key alive.
 */
async function resolveApiKey(
    db: GlobalDatabase,
    headers: Headers
): Promise<UserSession | null> {
    const presented = apiKeyFromHeaders(headers)
    if (presented === null) return null

    const rows = await db
        .select()
        .from(apikey)
        .where(eq(apikey.key, digestKey(presented)))
        .limit(1)
    const key = rows[0]
    if (key === undefined || key.enabled === false) return null

    const now = Date.now()
    if (key.expiresAt !== null && key.expiresAt.getTime() <= now) return null

    const credentialRole = credentialRoleOf(key.metadata)
    if (credentialRole === null) return null

    const owners = await db
        .select()
        .from(user)
        .where(eq(user.id, key.referenceId))
        .limit(1)
    const owner = owners[0]
    if (owner === undefined || owner.banned === true) {
        return null
    }

    const roleRows = await db
        .select({
            name: roles.name,
            rank: roles.rank,
            permissions: roles.permissions,
        })
        .from(roles)
        .where(
            and(
                eq(roles.scope, 'platform'),
                inArray(roles.name, [credentialRole, owner.role])
            )
        )
    const ceiling = roleRows.find((row) => row.name === credentialRole)
    const own = roleRows.find((row) => row.name === owner.role)
    if (ceiling === undefined || own === undefined) return null
    if (ceiling.rank >= own.rank) return null
    const exceeds = ceiling.permissions.some(
        (permission) => !own.permissions.includes(permission)
    )
    if (exceeds) return null

    return {
        session: {
            id: key.id,
            token: key.id,
            userId: owner.id,
            expiresAt: key.expiresAt ?? new Date(now + 3_600_000),
            createdAt: key.createdAt,
            updatedAt: key.updatedAt,
            ipAddress: null,
            userAgent: null,
        },
        user: { ...owner, role: credentialRole },
    }
}
