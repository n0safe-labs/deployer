import z from 'zod/v4'

import { projectAssignableRoleSchema } from '@deployer/contracts-entities'

/**
 * Copy-link invitation wire shapes (E02).
 *
 * The raw token is returned exactly once, in
 * {@link projectInvitationIssuedSchema}: only its hash is persisted
 * (`project_invitation.token_hash`), and the pending-invitation shape
 * (`projectInvitationSchema`, used by the list) deliberately has no token
 * field — a listed invitation can never be re-accepted from its listing.
 */

/** Lifecycle of a `project_invitation` row, derived by the service. */
export const projectInvitationStatusSchema = z.enum([
    'pending',
    'accepted',
    'revoked',
    'expired',
])
export type ProjectInvitationStatus = z.output<
    typeof projectInvitationStatusSchema
>

/**
 * The permissions an invitation may grant: the same optional booleans as
 * `inviteCollaboratorSchema`/`collaboratorSchema` in contracts-entities.
 * An absent flag means "whatever the role default grants".
 */
export const projectInvitationPermissionsSchema = z.object({
    canDeploy: z.boolean().optional(),
    canManageServices: z.boolean().optional(),
    canManageCollaborators: z.boolean().optional(),
    canViewLogs: z.boolean().optional(),
    canDeleteDeployments: z.boolean().optional(),
})

/** One pending invitation, as listed for a project. Never carries the token. */
export const projectInvitationSchema = z.object({
    id: z.uuid(),
    projectId: z.uuid(),
    email: z.email(),
    // Assignable only: ownership is transferred, never invited.
    role: projectAssignableRoleSchema,
    permissions: projectInvitationPermissionsSchema.nullable(),
    invitedBy: z.string(),
    createdAt: z.string(),
    expiresAt: z.string(),
    status: projectInvitationStatusSchema,
    acceptedAt: z.string().nullable(),
    revokedAt: z.string().nullable(),
})
export type ProjectInvitation = z.output<typeof projectInvitationSchema>

/**
 * Returned ONCE, when the invitation is minted. `token` is the raw token
 * (only its hash is stored) and `acceptPath` is the link to hand over —
 * `/projects/invitations/${token}`. No mail is sent: delivery is the link.
 */
export const projectInvitationIssuedSchema = z.object({
    invitation: projectInvitationSchema,
    token: z.string(),
    acceptPath: z.string(),
    delivery: z.object({
        method: z.literal('link'),
        mailSent: z.literal(false),
        note: z.string(),
    }),
})
export type ProjectInvitationIssued = z.output<
    typeof projectInvitationIssuedSchema
>

/** What an anonymous token holder sees before accepting (or why they can't). */
export const projectInvitationPreviewSchema = z.object({
    projectId: z.uuid(),
    projectName: z.string(),
    email: z.email(),
    role: projectAssignableRoleSchema,
    expiresAt: z.string(),
    valid: z.boolean(),
    reason: z.string().nullable(),
})
export type ProjectInvitationPreview = z.output<
    typeof projectInvitationPreviewSchema
>

/** The membership the accept call created. */
export const projectInvitationAcceptResultSchema = z.object({
    projectId: z.uuid(),
    projectName: z.string(),
    role: projectAssignableRoleSchema,
})
export type ProjectInvitationAcceptResult = z.output<
    typeof projectInvitationAcceptResultSchema
>
