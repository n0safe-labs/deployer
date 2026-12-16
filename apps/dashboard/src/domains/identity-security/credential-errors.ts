import { RECOVERY_COPY } from './recovery-copy'

export type CredentialRefusalCode =
    | 'last-passkey'
    | 'reauth-required'
    | 'invalid-password'
    | 'rate-limited'
    | 'unknown'

export interface ErrorLike {
    readonly status?: number | null
    readonly code?: string | null
    readonly message?: string | null
    readonly body?: { readonly code?: string | null } | null
}

/** An Error that preserves Better Auth's code/status so UI mapping never parses copy. */
export class AuthRequestError extends Error {
    readonly code: string | null
    readonly status: number | null

    constructor(
        message: string,
        options: { code?: string | null; status?: number | null } = {}
    ) {
        super(message)
        this.name = 'AuthRequestError'
        this.code = options.code ?? null
        this.status = options.status ?? null
    }
}

function codeOf(error: ErrorLike): string {
    return (error.body?.code ?? error.code ?? '').toUpperCase()
}

export function credentialRefusalCode(
    error: ErrorLike | null | undefined
): CredentialRefusalCode {
    if (!error) return 'unknown'
    const code = codeOf(error)
    const message = (error.message ?? '').toLowerCase()
    if (code === 'LAST_PASSKEY') return 'last-passkey'
    if (
        code === 'REAUTH_REQUIRED' ||
        message.includes('re-authentication') ||
        message.includes('step-up required') ||
        message.includes('verify with a passkey')
    ) {
        return 'reauth-required'
    }
    if (
        code === 'INVALID_PASSWORD' ||
        message.includes('invalid password') ||
        message.includes('current password is not')
    ) {
        return 'invalid-password'
    }
    if (
        error.status === 429 ||
        code === 'TOO_MANY_REQUESTS' ||
        message.includes('too many attempts') ||
        message.includes('rate limit')
    ) {
        return 'rate-limited'
    }
    return 'unknown'
}

export function credentialRefusalMessage(code: CredentialRefusalCode): string {
    switch (code) {
        case 'last-passkey':
            return RECOVERY_COPY.refusalLastPasskey
        case 'reauth-required':
            return RECOVERY_COPY.refusalReauth
        case 'invalid-password':
            return RECOVERY_COPY.refusalInvalidPassword
        case 'rate-limited':
            return RECOVERY_COPY.refusalRateLimited
        default:
            return RECOVERY_COPY.refusalUnknown
    }
}

export function credentialErrorMessage(error: unknown): string {
    const code = credentialRefusalCode(error as ErrorLike | null | undefined)
    if (code !== 'unknown') return credentialRefusalMessage(code)
    return error instanceof Error ? error.message : RECOVERY_COPY.refusalUnknown
}
