import { Context, Data, Effect } from 'effect'

import { fromAbortable } from '@n0safe-labs/effect-core'

import { mfaPolicyApplies, mfaSatisfies } from '@deployer/auth/authz'
import { apiKeyFromHeaders } from '@deployer/auth/server'
import {
    applySessionCredential,
    fallbackSessionFacts,
    mfaMethodsOf,
    type SessionCredentialFacts,
} from '@deployer/auth/server'

import { installedMfaPolicy } from '../../../../authz/access-policy/access-policy'

import type { UserSession } from '../auth-utils/auth-utils'
import type { Auth } from '../../../../../auth'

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

/** What the host's credential reader is asked: the key behind an API-key request, and the account either way. */
export interface SessionCredentialQuery {
    /** The `apikey` id, when the request authenticated with a key; null for a browser session. */
    readonly keyId: string | null
    readonly userId: string
    /** Better Auth's own column, already on the resolved session; saves one read per request. */
    readonly twoFactorEnabled: boolean
}

/** The reader a host supplies: the key row's ceiling plus the account's enrolled factors. */
export type SessionCredentialReader = (
    query: SessionCredentialQuery
) => Promise<SessionCredentialFacts | null>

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
     * owner, so without the cap a `viewer` key authenticates as its `superAdmin` owner. The reader also supplies the
     * key's resource scope and recorded permissions, which the access-policy seam enforces, and the account's enrolled
     * factors for the organisation MFA policy (`AUTH-064`). The reader is supplied by the app that owns the `apikey`
     * table; absent, the session is left uncapped (a host without the table) but still gets its factor facts from
     * Better Auth's own column.
     */
    static readonly live = class SessionResolverImpl implements SessionResolverShape {
        constructor(
            private readonly auth: Auth,
            /** The credential facts behind a session, or null when the host cannot read them. */
            private readonly readCredential?: SessionCredentialReader
        ) {}

        resolve(headers: Headers): ReturnType<SessionResolverShape['resolve']> {
            const auth = this.auth
            const readCredential = this.readCredential
            return fromAbortable(
                async (): Promise<UserSession | null> => {
                    const isKeyRequest = apiKeyFromHeaders(headers) !== null
                    const session = await getSession(auth, headers)
                    if (session === null) return null
                    if (typeof session.session.id !== 'string') return session

                    const facts =
                        readCredential === undefined
                            ? fallbackSessionFacts(session)
                            : ((await readCredential({
                                  keyId: isKeyRequest
                                      ? session.session.id
                                      : null,
                                  userId: session.user.id,
                                  twoFactorEnabled:
                                      session.user.twoFactorEnabled === true,
                              }).catch(() => null)) ??
                              (isKeyRequest
                                  ? {
                                        ...fallbackSessionFacts(session),
                                        // The key row could not be read: cap at the default role with no
                                        // permissions rather than letting the owner's session through.
                                        apiKey: {
                                            role: null,
                                            scope: {
                                                type: 'platform' as const,
                                            },
                                            permissions: [],
                                        },
                                    }
                                  : fallbackSessionFacts(session)))

                    const resolved = applySessionCredential(session, facts)
                    const policy = installedMfaPolicy()
                    if (policy?.enabled === true) {
                        const role = resolved.user.role ?? 'user'
                        const methods = mfaMethodsOf(resolved)
                        if (
                            mfaPolicyApplies(policy, { role }) &&
                            !mfaSatisfies(policy, methods)
                        ) {
                            resolved.user.mfaRequired = true
                        }
                    }
                    return resolved
                },
                (cause) => new SessionLookupFailed({ cause })
            )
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
