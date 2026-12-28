import type { Actor } from '@deployer/auth/authz'
import {
    apiKeyCredentialOfSession,
    mfaMethodsOf,
} from '@deployer/auth/server/session'
import { actorOf } from '@deployer/nest-effect/authz'
import type { UserSession } from '@deployer/shared/core/modules/auth/utils/auth-utils'

/**
 * The authorization actor for a resolved user session.
 *
 * `actorOf` is the same normalizer the request gate uses: it keeps the API key's
 * credential ceiling (`credential`) and the account's enrolled MFA factors (`mfa`)
 * so the access policy can enforce both at the agent boundary. The direct
 * fallback keeps the type total for a session shape `actorOf` cannot read.
 */
export function actorFromUserSession(session: UserSession): Actor {
    const actor = actorOf({ auth: { user: session.user } })
    if (actor !== null) return actor

    const credential = apiKeyCredentialOfSession(session)
    const mfa = mfaMethodsOf(session)
    return {
        id: session.user.id,
        role: session.user.role ?? 'member',
        ...(credential ? { credential } : {}),
        mfa,
    }
}
