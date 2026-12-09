import z from 'zod/v4'

/** Where an invitation stands, derived from its timestamps (never stored). */
export const invitationStatusSchema = z.enum([
    'pending',
    'used',
    'expired',
    'revoked',
])

/**
 * One invitation as the API shows it.
 *
 * The token — and its hash — are deliberately absent: the raw token exists only in the create response, because a list
 * that repeats it would make every invitation reachable to anyone who can read the list (`AUTH-065`).
 */
export const invitationSchema = z.object({
    id: z.uuid(),
    email: z.email(),
    role: z.string(),
    createdAt: z.coerce.date(),
    expiresAt: z.coerce.date(),
    usedAt: z.coerce.date().nullable(),
    revokedAt: z.coerce.date().nullable(),
    status: invitationStatusSchema,
    /** The inviter's display name; null when that account no longer exists. */
    invitedBy: z.string().nullable(),
    /**
     * The last recorded delivery answer: true when SMTP accepted the message, false only when
     * an attempt is recorded as failed, null when no result was recorded or delivery is still
     * pending.
     */
    emailDelivered: z.boolean().nullable(),
})

export type Invitation = z.infer<typeof invitationSchema>
