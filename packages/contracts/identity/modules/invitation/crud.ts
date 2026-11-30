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
 * The answer carries the token ONCE. There is no mail transport yet (`AUTH-015`), so the caller is expected to hand the
 * link over out of band; the service never invents a delivery that does not exist.
 */
export const invitationCreateContract = invitationOps
    .create()
    .path('/invitations')
    .input((b) => b.body(createBody))
    .output(
        z.object({
            invitation: invitationSchema,
            token: z.string(),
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
