import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { apiKeyFromHeaders } from '@deployer/auth/server'
import { bffContract } from '@deployer/bff-contracts'
import { accessSelf, procedure } from '@deployer/nest-effect'

import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { AuthSessionService } from '../services/auth-session.service'

/**
 * The request's headers as a web `Headers`.
 *
 * The oRPC context types `request` as a web `Request`, but the Nest host hands
 * it the Express request, whose `headers` is a plain Node record. The auth
 * middlewares normalize the same way; a bare `headers.get` would throw before
 * the first session read.
 */
function requestHeaders(request: Request): Headers {
    const raw: unknown = request.headers
    if (raw instanceof Headers) return raw
    const headers = new Headers()
    for (const [name, value] of Object.entries(
        (raw ?? {}) as Record<string, string | string[] | undefined>
    )) {
        if (value === undefined) continue
        headers.set(name, Array.isArray(value) ? value.join(', ') : value)
    }
    return headers
}

/**
 * `auth.session` — `deployer whoami` asks the server who the stored credential is.
 *
 * Self-scoped: `accessSelf` proves the handler can only read the session's own
 * user. The token is never echoed; the credential KIND is useful ("is this a
 * session or an API key?") and safe.
 */
@Controller()
export class AuthSessionController {
    @Implement(bffContract.auth.session)
    session() {
        return procedure(bffContract.auth.session)
            .use(requireAuth())
            .use(
                accessSelf(
                    'the caller reads their own session',
                    ({ context }) => context.auth.user.id
                )
            )
            .effect(function* ({ context }) {
                const session = context.auth.requireAuth()
                const credential =
                    apiKeyFromHeaders(requestHeaders(context.request)) === null
                        ? ('session' as const)
                        : ('api_token' as const)
                const auth = yield* AuthSessionService
                return yield* auth.session(session, credential)
            })
    }
}
