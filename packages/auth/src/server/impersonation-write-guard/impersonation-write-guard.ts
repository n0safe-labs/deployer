import {
    APIError,
    createAuthMiddleware,
    getSessionFromCtx,
} from 'better-auth/api'

/**
 * The endpoints that change the signed-in account or its credentials.
 *
 * An impersonated session is READ-ONLY by default (`DEC-AUTH-25`). The oRPC
 * boundary downgrades it to the platform `viewer` role, but Better Auth's own
 * endpoints never pass through that boundary: without this guard an
 * impersonating administrator could add a passkey, change the target's email,
 * disable 2FA or mint backup codes. Enabling writes after a passkey step-up
 * (`/enable-impersonation-writes`) is the only way through.
 */
export const IMPERSONATED_WRITE_PATHS: readonly string[] = [
    '/change-email',
    '/change-password',
    '/set-password',
    '/delete-user',
    '/update-user',
    '/link-social',
    '/unlink-account',
    '/revoke-session',
    '/revoke-sessions',
    '/revoke-other-sessions',
    '/two-factor/enable',
    '/two-factor/disable',
    '/two-factor/generate-backup-codes',
    '/passkey/generate-register-options',
    '/passkey/verify-registration',
    '/passkey/delete-passkey',
    '/passkey/update-passkey',
    '/api-key/create',
    '/api-key/delete',
    '/api-key/update',
    '/device/approve',
    '/device/deny',
    '/verify-email',
]

export interface ImpersonatedSession {
    readonly impersonatedBy?: string | null | undefined
    readonly impersonationWrites?: boolean | null | undefined
}

/**
 * Whether this request must be refused.
 *
 * Reads, sign-out and the two impersonation controls are always allowed; a
 * normal session is never affected. `impersonationWrites: true` is the explicit
 * step-up opt-in and is the only exception.
 */
export function isImpersonatedWrite(
    path: string,
    session: ImpersonatedSession | null | undefined
): boolean {
    if (!IMPERSONATED_WRITE_PATHS.includes(path)) return false
    if (
        session?.impersonatedBy === null ||
        session?.impersonatedBy === undefined
    ) {
        return false
    }
    return session.impersonationWrites !== true
}

/** Refuse a credential write inside a read-only impersonated session. */
export function impersonationWriteGuard() {
    return createAuthMiddleware(async (ctx) => {
        if (!IMPERSONATED_WRITE_PATHS.includes(ctx.path)) return
        const resolved = await getSessionFromCtx(ctx)
        const session = resolved?.session as ImpersonatedSession | undefined
        if (!isImpersonatedWrite(ctx.path, session)) return
        throw new APIError('FORBIDDEN', {
            message:
                'This session is impersonating another account and is read-only. Enable writes with a passkey step-up first.',
        })
    })
}
