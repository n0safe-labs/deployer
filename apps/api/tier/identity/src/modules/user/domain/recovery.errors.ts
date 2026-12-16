import { domainError } from '@n0safe-labs/effect-core'

/** The reset token is unknown, consumed, expired, or the new password was rejected. */
export class PasswordResetInvalid extends domainError(
    'PasswordResetInvalid',
    'validation'
)<{
    readonly reason: string
}>() {
    override publicMessage() {
        return this.reason
    }
}

/** Too many recovery requests/resets in the bounded window. */
export class PasswordRecoveryRateLimited extends domainError(
    'PasswordRecoveryRateLimited',
    'conflict'
)<{
    readonly retryAfterSeconds: number
    readonly reason: string
}>() {
    override publicData() {
        return { retryAfterSeconds: this.retryAfterSeconds }
    }
    override publicMessage() {
        return this.reason
    }
}

export type PasswordRecoveryFailure =
    PasswordResetInvalid | PasswordRecoveryRateLimited
