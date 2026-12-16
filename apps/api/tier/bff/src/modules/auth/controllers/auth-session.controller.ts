import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { apiKeyFromHeaders } from '@deployer/auth/server'
import { bffContract } from '@deployer/bff-contracts'
import { accessPublic, accessSelf, procedure } from '@deployer/nest-effect'
import {
    publicAccess,
    requireAuth,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { AuthRecoveryService } from '../services/auth-recovery.service'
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

    @Implement(bffContract.auth.recoveryStatus)
    recoveryStatus() {
        return procedure(bffContract.auth.recoveryStatus)
            .use(publicAccess())
            .use(
                accessPublic(
                    'recovery capability status only: reports whether the deployment can send mail, never an account fact'
                )
            )
            .effect(function* () {
                const recovery = yield* AuthRecoveryService
                return yield* recovery.status()
            })
    }

    @Implement(bffContract.auth.forgotPassword)
    forgotPassword() {
        return procedure(bffContract.auth.forgotPassword)
            .use(publicAccess())
            .use(
                accessPublic(
                    'forgot password: anonymous, rate-limited and account-agnostic; the reset link is mailed only'
                )
            )
            .effect(function* ({ input }) {
                const recovery = yield* AuthRecoveryService
                return yield* recovery.forgotPassword(input.email)
            })
    }

    @Implement(bffContract.auth.resetPassword)
    resetPassword() {
        return procedure(bffContract.auth.resetPassword)
            .use(publicAccess())
            .use(
                accessPublic(
                    'reset password: the single-use, expiring token in the body is the credential'
                )
            )
            .effect(function* ({ input }) {
                const recovery = yield* AuthRecoveryService
                return yield* recovery.resetPassword(
                    input.token,
                    input.newPassword
                )
            })
    }
}
