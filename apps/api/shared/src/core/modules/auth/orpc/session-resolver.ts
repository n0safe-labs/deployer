import { Context, Data, Effect } from 'effect'

import { cappedApiKeyRole } from '@deployer/auth/authz'
import { apiKeyFromHeaders } from '@deployer/auth/server'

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

/** Tag and contract: how a request's session is found. Better Auth is the implementation (`SessionResolver.live`). */
export class SessionResolver extends Context.Service<
    SessionResolver,
    SessionResolverShape
>()('auth/SessionResolver') {
    /**
     * Resolves the session through Better Auth's `getSession`, which verifies the signed cookie and reads the
     * session row. Its answer comes back in one of three shapes (a wrapped `Response`, a bare `Response`, or the
     * session itself), all of which are read here.
     *
     * An API-KEY session is capped to the key's recorded role (`AUTH-056`): Better Auth mints it for the key's
     * owner, so without the cap a `viewer` key authenticates as its `superAdmin` owner. The reader is supplied by
     * the app that owns the `apikey` table; absent, no session is capped (a host without the table).
     */
    static readonly live = class SessionResolverImpl implements SessionResolverShape {
        constructor(
            private readonly auth: Auth,
            /** The credential ceiling recorded on an API-key row, or null. */
            private readonly readApiKeyRole?: (
                keyId: string
            ) => Promise<string | null>
        ) {}

        resolve(headers: Headers): ReturnType<SessionResolverShape['resolve']> {
            const auth = this.auth
            const readApiKeyRole = this.readApiKeyRole
            return Effect.tryPromise({
                try: async (): Promise<UserSession | null> => {
                    const isKeyRequest = apiKeyFromHeaders(headers) !== null
                    const session = await getSession(auth, headers)
                    if (session === null) return null
                    if (!isKeyRequest || readApiKeyRole === undefined)
                        return session
                    if (typeof session.session.id !== 'string') return session

                    const keyRole = await readApiKeyRole(session.session.id).catch(
                        () => null
                    )
                    const capped = cappedApiKeyRole(
                        session.user.role ?? null,
                        keyRole
                    )
                    if (capped !== null)
                        session.user = { ...session.user, role: capped }
                    return session
                },
                catch: (cause) => new SessionLookupFailed({ cause }),
            })
        }
    }
}

/** Better Auth's three answer shapes, read as one session or null. */
async function getSession(
    auth: Auth,
    headers: Headers
): Promise<UserSession | null> {
    const raw: unknown = await auth.api.getSession({
        headers,
        asResponse: false,
    })
    if (raw === null || typeof raw !== 'object') return null

    const response =
        raw instanceof Response
            ? raw
            : 'response' in raw && raw.response instanceof Response
              ? raw.response
              : null
    if (response !== null) {
        return response.ok
            ? ((await response.json().catch(() => null)) as UserSession | null)
            : null
    }
    return 'session' in raw && 'user' in raw ? (raw as UserSession) : null
}
