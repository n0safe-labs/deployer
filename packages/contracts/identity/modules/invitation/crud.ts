import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

import { invitationSchema, invitationStatusSchema } from './schema'

const invitationOps = standard.zod(invitationSchema, 'invitation')

/** How long an invitation lives. Long enough to survive a weekend, short enough to expire on its own. */
export const INVITATION_TTL_HOURS = 72

const createBody = z.object({
    email: z.email(),
    /** Capped server-side against the inviter's own rank; `superAdmin` is never inviteable. */
    role: z.string().min(2).max(32),
})

const acceptBody = z.object({
    token: z.string().min(16),
    name: z.string().min(1).max(120),
    password: z.string().min(8).max(200),
})

/**
 * Issue an invitation (`user:create`).
 *
 * The answer carries the token ONCE. When SMTP is configured the identity service also mails the invitation; the token
 * is returned regardless, so a deployment without a transport (or a transient failure) falls back to sharing the link out
 * of band. The service never claims a delivery that did not happen: `emailDelivered` is the transport's answer.
 */
export const invitationCreateContract = invitationOps
    .create()
    .path('/invitations')
    .input((b) => b.body(createBody))
    .output(
        z.object({
            invitation: invitationSchema,
            token: z.string(),
            /** True when the SMTP transport accepted the invitation message during this request. */
            emailDelivered: z.boolean(),
            /** Why it was not mailed, e.g. `smtp_not_configured: …`; null when delivered. */
            emailReason: z.string().nullable(),
        })
    )
    .tags('Invitations')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** The pending/used/expired/revoked ledger (`user:list`). Tokens are never included. */
export const invitationListContract = invitationOps
    .list()
    .path('/invitations')
    .input((b) =>
        b.query(z.object({ status: invitationStatusSchema.optional() }))
    )
    .output(z.object({ data: z.array(invitationSchema) }))
    .tags('Invitations')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Retire an unused invitation (`user:create`). */
export const invitationRevokeContract = invitationOps
    .delete()
    .path('/invitations/{id}')
    .input((b) => b.params(z.object({ id: z.uuid() })))
    .output(z.object({ revoked: z.literal(true) }))
    .tags('Invitations')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * Replace a pending or expired invitation's link (`user:create`).
 *
 * Resending rotates the token and extends expiry; the previous link stops working.
 * The new token is shown once, and delivery reports the mail transport honestly.
 */
export const invitationResendContract = invitationOps
    .create()
    .path('/invitations/{id}/resend')
    .input((b) => b.params(z.object({ id: z.uuid() })).body(z.object({})))
    .output(
        z.object({
            invitation: invitationSchema,
            token: z.string(),
            emailDelivered: z.boolean(),
            emailReason: z.string().nullable(),
        })
    )
    .tags('Invitations')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * What a recipient sees before spending an invitation: who it is for, who sent it and whether it still works.
 *
 * Public for the same reason as `accept`: the token IS the credential, and the answer is only what the page needs to
 * greet the person. An unknown token is refused, never answered with a guess.
 */
export const invitationPreviewContract = invitationOps
    .list()
    .path('/invitations/preview')
    .input((b) => b.query(z.object({ token: z.string().min(16) })))
    .output(
        z.object({
            email: z.email(),
            role: z.string(),
            /** The inviter's display name; `null` when that account no longer exists. */
            invitedBy: z.string().nullable(),
            expiresAt: z.coerce.date(),
            state: invitationStatusSchema,
        })
    )
    .tags('Invitations')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * Accept an invitation: spend the token, create the account with the invited role.
 *
 * Public by construction — the hashed, single-use, expiring token IS the credential. The token is spent in the same
 * transaction that writes the user, so a failed accept leaves the invitation usable and a double accept provisions
 * exactly one account.
 */
export const invitationAcceptContract = invitationOps
    .create()
    .path('/invitations/accept')
    .input((b) => b.body(acceptBody))
    .output(
        z.object({
            userId: z.string(),
            email: z.email(),
            role: z.string(),
        })
    )
    .tags('Invitations')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()
