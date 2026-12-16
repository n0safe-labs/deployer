import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import {
    confirmPasswordResetContract,
    passwordRecoveryStatusContract,
    requestPasswordResetContract,
} from '@deployer/identity-contracts'
import { accessPublic, procedure } from '@deployer/nest-effect'
import { publicAccess } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { PasswordRecoveryService } from '../services/password-recovery.service'

/** Client address from a web `Headers` or Node/Express header record. */
function clientIp(request: unknown): string | null {
    const raw = (request as { headers?: unknown } | null | undefined)?.headers
    const read = (name: string): string | null => {
        if (raw instanceof Headers) return raw.get(name)
        if (raw !== null && typeof raw === 'object') {
            const value = (raw as Record<string, unknown>)[name]
            if (typeof value === 'string') return value
            if (Array.isArray(value) && typeof value[0] === 'string')
                return value[0]
        }
        return null
    }
    const forwarded = read('x-forwarded-for')
    if (forwarded !== null) {
        const first = forwarded.split(',')[0]?.trim()
        if (first !== undefined && first.length > 0) return first
    }
    const real = read('x-real-ip')?.trim()
    return real !== undefined && real.length > 0 ? real : null
}

/**
 * Public account recovery surface. Every route is anonymous by design: the
 * request answer is account-agnostic and rate-limited, and the reset route's
 * single-use, expiring token is the credential.
 */
@Controller()
export class RecoveryController {
    @Implement(passwordRecoveryStatusContract)
    passwordRecoveryStatus() {
        return procedure(passwordRecoveryStatusContract)
            .use(publicAccess())
            .use(
                accessPublic(
                    'recovery transport capability only: reports whether mail is available, never an account fact'
                )
            )
            .effect(function* () {
                const recovery = yield* PasswordRecoveryService
                return yield* recovery.status()
            })
    }

    @Implement(requestPasswordResetContract)
    requestPasswordReset() {
        return procedure(requestPasswordResetContract)
            .use(publicAccess())
            .use(
                accessPublic(
                    'forgot password: anonymous, rate-limited and account-agnostic; the link goes only to the mailbox'
                )
            )
            .effect(function* ({ input, context }) {
                const recovery = yield* PasswordRecoveryService
                return yield* recovery.requestPasswordReset({
                    email: input.email,
                    ip: clientIp(context.request),
                })
            })
    }

    @Implement(confirmPasswordResetContract)
    confirmPasswordReset() {
        return procedure(confirmPasswordResetContract)
            .use(publicAccess())
            .use(
                accessPublic(
                    'reset password: the single-use, expiring token in the body is the credential'
                )
            )
            .effect(function* ({ input, context }) {
                const recovery = yield* PasswordRecoveryService
                return yield* recovery.confirmPasswordReset({
                    token: input.token,
                    newPassword: input.newPassword,
                    ip: clientIp(context.request),
                })
            })
    }
}
