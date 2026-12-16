import {
    APIError,
    createAuthMiddleware,
    getSessionFromCtx,
} from 'better-auth/api'

/**
 * Credential-changing endpoints that require a fresh passkey step-up (`AUTH-062`).
 *
 * Better Auth validates the current password for the two-factor endpoints, but a
 * stolen session plus password still should not be able to strip a second factor
 * or mint fresh recovery codes. Passkey removal has no password check in Better
 * Auth at all, so the guard is the only re-authentication gate there.
 */
export const REAUTH_CREDENTIAL_PATHS: readonly string[] = [
    '/two-factor/disable',
    '/two-factor/generate-backup-codes',
    '/passkey/delete-passkey',
]

/** Endpoints whose target is a passkey row: removing the last one would lock the account out. */
export const LAST_PASSKEY_PATH = '/passkey/delete-passkey'

export interface CredentialGuardOptions {
    /** Whether this session holds a fresh passkey step-up proof. Absent means no proof can exist. */
    readonly hasStepUp?: (sessionId: string) => Promise<boolean>
}

export function requiresCredentialReauth(path: string): boolean {
    return REAUTH_CREDENTIAL_PATHS.includes(path)
}

/** Refuse to remove the only passkey an account has. */
export function isLastPasskey(passkeyCount: number): boolean {
    return passkeyCount <= 1
}

export type CredentialGuardRefusal = 'reauth-required' | 'last-passkey'

/**
 * Pure decision half of the guard, so the policy is testable without Better Auth.
 */
export function credentialWriteRefusal(input: {
    readonly path: string
    readonly steppedUp: boolean
    readonly passkeyCount?: number
}): CredentialGuardRefusal | null {
    if (!requiresCredentialReauth(input.path)) return null
    if (!input.steppedUp) return 'reauth-required'
    if (
        input.path === LAST_PASSKEY_PATH &&
        isLastPasskey(input.passkeyCount ?? 0)
    ) {
        return 'last-passkey'
    }
    return null
}

/**
 * Better Auth `before` middleware guarding 2FA disable / backup-code regeneration
 * and passkey removal. It runs before the endpoint's own handler, so a refusal
 * never reaches the credential write.
 */
export function credentialGuard(options: CredentialGuardOptions = {}) {
    return createAuthMiddleware(async (ctx) => {
        if (!requiresCredentialReauth(ctx.path)) return

        const resolved = await getSessionFromCtx(ctx)
        const session = resolved?.session
        const userId = resolved?.user.id
        if (session === undefined || userId === undefined) {
            throw new APIError('UNAUTHORIZED', {
                message: 'Authentication required',
                code: 'UNAUTHORIZED',
            })
        }

        const steppedUp =
            options.hasStepUp === undefined
                ? false
                : await options.hasStepUp(session.id)

        let passkeyCount: number | undefined
        if (ctx.path === LAST_PASSKEY_PATH && steppedUp) {
            const rows = await ctx.context.adapter.findMany({
                model: 'passkey',
                where: [{ field: 'userId', value: userId }],
            })
            passkeyCount = rows.length
        }

        const refusal = credentialWriteRefusal({
            path: ctx.path,
            steppedUp,
            ...(passkeyCount === undefined ? {} : { passkeyCount }),
        })
        if (refusal === 'reauth-required') {
            throw new APIError('FORBIDDEN', {
                message:
                    'Re-authentication required: verify with a passkey in the last five minutes and retry.',
                code: 'REAUTH_REQUIRED',
            })
        }
        if (refusal === 'last-passkey') {
            throw new APIError('FORBIDDEN', {
                message:
                    'The last passkey cannot be removed: add another passkey first.',
                code: 'LAST_PASSKEY',
            })
        }
    })
}
