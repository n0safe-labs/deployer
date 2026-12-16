import { RECOVERY_COPY } from './recovery-copy'

import type { ErrorLike } from './credential-errors'

export type RecoveryDelivery = 'sent' | 'queued' | 'unavailable'

export interface ForgotResultLike {
    readonly accepted: true
    readonly delivery: RecoveryDelivery
    readonly reason: string | null
    readonly manualPath: string | null
}

export interface ForgotViewState {
    readonly kind: 'queued' | 'unavailable'
    readonly title: string
    readonly body: string
    readonly reason: string | null
    readonly manualPath: string | null
}

export function forgotViewState(result: ForgotResultLike): ForgotViewState {
    if (result.delivery === 'unavailable') {
        return {
            kind: 'unavailable',
            title: RECOVERY_COPY.forgotUnavailableTitle,
            body: RECOVERY_COPY.forgotUnavailableBody,
            reason: result.reason,
            manualPath: result.manualPath,
        }
    }
    return {
        kind: 'queued',
        title: RECOVERY_COPY.forgotQueuedTitle,
        body: RECOVERY_COPY.forgotQueuedBody,
        reason: null,
        manualPath: null,
    }
}

export type ResetFailureCode =
    | 'missing-token'
    | 'invalid-token'
    | 'rate-limited'
    | 'password-policy'
    | 'unknown'

export interface ResetFailureCopy {
    readonly title: string
    readonly body: string
}

export function resetFailureCode(
    error: ErrorLike | null | undefined,
    tokenPresent: boolean
): ResetFailureCode {
    if (!tokenPresent) return 'missing-token'
    if (!error) return 'unknown'
    const code = (error.body?.code ?? error.code ?? '').toUpperCase()
    const message = (error.message ?? '').toLowerCase()
    if (error.status === 429 || code === 'TOO_MANY_REQUESTS') {
        return 'rate-limited'
    }
    if (
        code === 'PASSWORD_TOO_SHORT' ||
        code === 'PASSWORD_TOO_LONG' ||
        message.includes('does not meet the policy')
    ) {
        return 'password-policy'
    }
    if (
        code === 'INVALID_TOKEN' ||
        code === 'USER_NOT_FOUND' ||
        message.includes('invalid or has expired') ||
        message.includes('reset link')
    ) {
        return 'invalid-token'
    }
    if (error.status === 409 && message.includes('too many')) {
        return 'rate-limited'
    }
    return 'unknown'
}

export function resetFailureCopy(code: ResetFailureCode): ResetFailureCopy {
    switch (code) {
        case 'missing-token':
            return {
                title: RECOVERY_COPY.resetMissingTitle,
                body: RECOVERY_COPY.resetMissingBody,
            }
        case 'invalid-token':
        case 'password-policy':
            return {
                title: RECOVERY_COPY.resetInvalidTitle,
                body: RECOVERY_COPY.resetInvalidBody,
            }
        case 'rate-limited':
            return {
                title: RECOVERY_COPY.resetRateTitle,
                body: RECOVERY_COPY.resetRateBody,
            }
        default:
            return {
                title: RECOVERY_COPY.resetUnknownTitle,
                body: RECOVERY_COPY.resetUnknownBody,
            }
    }
}

export interface EmailChangeGate {
    readonly available: boolean
    readonly reason: string | null
    readonly note: string | null
}

export function emailChangeGate(
    status:
        | {
              readonly mailTransport: 'configured' | 'unavailable'
              readonly reason: string | null
              readonly emailChangeAvailable: boolean
          }
        | undefined
        | null
): EmailChangeGate {
    if (status === undefined || status === null) {
        return {
            available: false,
            reason: null,
            note: RECOVERY_COPY.emailChangeStatusLoading,
        }
    }
    if (!status.emailChangeAvailable) {
        return {
            available: false,
            reason: status.reason,
            note: RECOVERY_COPY.emailChangeUnavailableBody,
        }
    }
    return { available: true, reason: null, note: null }
}
