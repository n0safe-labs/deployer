import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * The caller's own session — what `deployer whoami` prints.
 *
 * ── WHY THIS IS ONE PROCEDURE, NOT TWO SCREEN READS MERGED IN THE CLI ───────
 * `access.overview` has the capabilities but not the email or the session id;
 * `settings.accountGet` has the profile but not the expiry or the credential
 * kind. Merging them in the client is exactly the "CLI re-implements the screen"
 * smell the architecture forbids. One self-scoped procedure answers the questions
 * `whoami` asks, and the dashboard can read it too.
 *
 * Nothing here is a token, a cookie or a fingerprint of the raw credential: the
 * email/name, the session metadata and the role's capabilities are enough to
 * tell a person who they are, and are safe to print.
 */
export const authSessionUserSchema = z.object({
    id: z.string(),
    name: z.string(),
    email: z.string(),
    /** The platform role's slug; null when the account has no role row. */
    role: z.string().nullable(),
})
export type AuthSessionUser = z.output<typeof authSessionUserSchema>

export const authSessionSessionSchema = z.object({
    id: z.string(),
    createdAt: z.string(),
    expiresAt: z.string(),
    ipAddress: z.string().nullable(),
    userAgent: z.string().nullable(),
    /** The account this session is impersonating, when it is an impersonation. */
    impersonatedBy: z.string().nullable(),
})
export type AuthSessionSession = z.output<typeof authSessionSessionSchema>

/**
 * What the credential is. `device_session` is reserved for a session minted by
 * the device flow; today the auth edge cannot distinguish one from a normal
 * session, so it is never reported (see the controller).
 */
export const authSessionCredentialSchema = z.enum([
    'session',
    'api_token',
    'device_session',
])
export type AuthSessionCredential = z.output<typeof authSessionCredentialSchema>

export const authSessionAssuranceSchema = z.object({
    /**
     * 1 = a password session, 2 = a TOTP proof, 3 = a passkey user
     * verification. Reported from the step-up service; never guessed.
     */
    aal: z.number().int().min(0).max(3),
    stepUp: z.boolean(),
    critical: z.boolean(),
    verifiedAt: z.string().nullable(),
})
export type AuthSessionAssurance = z.output<typeof authSessionAssuranceSchema>

export const authSessionSchema = z.object({
    user: authSessionUserSchema,
    session: authSessionSessionSchema,
    credential: authSessionCredentialSchema,
    assurance: authSessionAssuranceSchema,
    /** Permission keys such as `project:read`; empty when the catalogue was unreadable. */
    capabilities: z.array(z.string()),
})
export type AuthSession = z.output<typeof authSessionSchema>

const authSessionOps = standard.zod(authSessionSchema, 'authSession')

/**
 * Self-scoped: `requireAuth()` + `accessSelf(...)` in the controller. A caller
 * can only read their own session, and the handler never takes a user id from
 * the request.
 */
export const authSessionContract = authSessionOps
    .list()
    .path('/auth/session')
    .input(z.object({}))
    .output(authSessionSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const authRecoveryStatusSchema = z.object({
    mailTransport: z.enum(['configured', 'unavailable']),
    reason: z.string().nullable(),
    emailChangeAvailable: z.boolean(),
})
export type AuthRecoveryStatus = z.output<typeof authRecoveryStatusSchema>

export const authForgotPasswordContract = standard
    .zod(
        z.object({
            accepted: z.literal(true),
            delivery: z.enum(['sent', 'queued', 'unavailable']),
            reason: z.string().nullable(),
            manualPath: z.string().nullable(),
        }),
        'authForgotPassword'
    )
    .create()
    .path('/auth/forgot-password')
    .input((b) => b.body(z.object({ email: z.email() })))
    .output(
        z.object({
            accepted: z.literal(true),
            delivery: z.enum(['sent', 'queued', 'unavailable']),
            reason: z.string().nullable(),
            manualPath: z.string().nullable(),
        })
    )
    .tags('Auth')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const authResetPasswordContract = standard
    .zod(z.object({ reset: z.literal(true) }), 'authResetPassword')
    .create()
    .path('/auth/reset-password')
    .input((b) =>
        b.body(
            z.object({
                token: z.string().min(16).max(512),
                newPassword: z.string().min(8).max(128),
            })
        )
    )
    .output(z.object({ reset: z.literal(true) }))
    .tags('Auth')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const authRecoveryStatusContract = standard
    .zod(authRecoveryStatusSchema, 'authRecoveryStatus')
    .read()
    .path('/auth/recovery/status')
    .input(z.object({}))
    .output(authRecoveryStatusSchema)
    .tags('Auth')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const authContract = oc.router({
    session: authSessionContract,
    recoveryStatus: authRecoveryStatusContract,
    forgotPassword: authForgotPasswordContract,
    resetPassword: authResetPasswordContract,
})

export type AuthContract = typeof authContract
