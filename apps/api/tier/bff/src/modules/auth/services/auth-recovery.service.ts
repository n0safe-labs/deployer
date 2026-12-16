import { Context, Effect } from 'effect'

import { IdentityReadsPort } from '@/clients/service-clients.clients.port'

/**
 * Public account recovery delegated to identity. The BFF shapes nothing here:
 * identity owns the token, outbox, throttles and typed refusals.
 */
class AuthRecoveryServiceImpl {
    status() {
        return Effect.gen(function* () {
            const identity = yield* IdentityReadsPort
            return yield* identity.effect.security.passwordRecoveryStatus({})
        })
    }

    forgotPassword(email: string) {
        return Effect.gen(function* () {
            const identity = yield* IdentityReadsPort
            return yield* identity.effect.security.requestPasswordReset({
                email,
            })
        })
    }

    resetPassword(token: string, newPassword: string) {
        return Effect.gen(function* () {
            const identity = yield* IdentityReadsPort
            return yield* identity.effect.security.confirmPasswordReset({
                token,
                newPassword,
            })
        })
    }
}

export type AuthRecoveryServiceShape = AuthRecoveryServiceImpl

export class AuthRecoveryService extends Context.Service<
    AuthRecoveryService,
    AuthRecoveryServiceShape
>()('bff/AuthRecoveryService') {
    static readonly live = AuthRecoveryServiceImpl
}
