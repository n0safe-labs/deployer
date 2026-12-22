import { oc } from '@orpc/contract'
import z from 'zod/v4'

import {
    RouteBuilder,
    standard,
    standardDomainErrorContracts,
    standardDomainErrorPayloadSchema,
} from '@deployer/orpc-utils'

/**
 * Organizations (tenancy): the shell's switcher, the members screen and the invitation flow.
 *
 * ── WHY THIS MODULE IS SELF-CONTAINED ───────────────────────────────────────
 * The shapes are screen-shaped, not identity's rows: the dashboard renders a role LABEL
 * beside a raw slug, a member count beside a name, and words such as `pending` that the
 * invitation page can act on. `bff-contracts` does not depend on `identity-contracts`
 * (the BFF talks to identity over its client port), so the module carries its own schemas
 * rather than re-exporting the service's.
 *
 * ── WHY CAPABILITIES COME FROM THE SERVER ──────────────────────────────────
 * The shell hides "invite", "transfer" and "delete" from people who cannot use them. A
 * role table restated in the browser would drift from the one identity enforces, so the
 * context procedure answers the caller's capabilities and the identity service remains
 * the authority on every write.
 *
 * ── WHY THE INVITATION PREVIEW IS PUBLIC ───────────────────────────────────
 * The recipient has no account yet: the single-use, expiring token in the link is the
 * credential. The preview names only what the accept page greets the person with, and
 * accepting or declining requires a session.
 *
 * Every exported symbol is prefixed `organization…` / `organizations…` so `index.ts` can
 * `export *` without colliding with the identity modules composed beside it.
 */

/** A slug is stable in URLs, so it is restricted to what a hostname can carry. */
export const organizationSlugSchema = z
    .string()
    .trim()
    .min(2)
    .max(48)
    .regex(
        /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
        'lowercase letters and digits, joined by single -'
    )

// ─── The switcher ───────────────────────────────────────────────────────────

/** One organization the caller belongs to, as the switcher lists it. */
export const organizationSummarySchema = z.object({
    id: z.string(),
    name: z.string(),
    slug: z.string(),
    /** The caller's role in this organization (`owner`, `admin`, `member`, or a custom slug). */
    role: z.string(),
    /** The role as the screen words it; equals the slug when identity names no such role. */
    roleLabel: z.string(),
    /** Members including the owner; `null` when identity did not count them, never a guessed 0. */
    memberCount: z.number().int().nonnegative().nullable(),
})
export type OrganizationSummary = z.output<typeof organizationSummarySchema>

/** What the caller may do in the active organization. */
export const organizationCapabilitiesSchema = z.object({
    /** Change the organization, its members and their roles. */
    canManage: z.boolean(),
    /** Issue and revoke invitations. */
    canInvite: z.boolean(),
    /** Hand ownership to another member. */
    canTransfer: z.boolean(),
    /** Delete the organization. */
    canDelete: z.boolean(),
})
export type OrganizationCapabilities = z.output<
    typeof organizationCapabilitiesSchema
>

/** The shell's answer: which organization is active, the switcher's rows, and the caller's powers. */
export const organizationContextSchema = z.object({
    activeOrganizationId: z.string().nullable(),
    organizations: z.array(organizationSummarySchema),
    capabilities: organizationCapabilitiesSchema,
})
export type OrganizationContext = z.output<typeof organizationContextSchema>

// ─── Members ────────────────────────────────────────────────────────────────

export const organizationMemberSchema = z.object({
    userId: z.string(),
    /** The person's display name, or the account id when identity has no name. */
    name: z.string(),
    email: z.string(),
    role: z.string(),
    roleLabel: z.string(),
    /** True for the caller's own row, so the screen can word "you" and hide "remove". */
    isYou: z.boolean(),
    joinedAt: z.string().nullable(),
})
export type OrganizationMember = z.output<typeof organizationMemberSchema>

export const organizationMembersSchema = z.object({
    items: z.array(organizationMemberSchema),
    total: z.number().int().nonnegative(),
})
export type OrganizationMembers = z.output<typeof organizationMembersSchema>

// ─── Invitations ────────────────────────────────────────────────────────────

export const organizationInvitationStatusSchema = z.enum([
    'pending',
    'accepted',
    'declined',
    'revoked',
    'expired',
])
export type OrganizationInvitationStatus = z.output<
    typeof organizationInvitationStatusSchema
>

export const organizationInvitationSchema = z.object({
    id: z.string(),
    email: z.string(),
    role: z.string(),
    roleLabel: z.string(),
    status: organizationInvitationStatusSchema,
    createdAt: z.string(),
    expiresAt: z.string(),
    /** The inviter's display name; `null` when that account no longer exists. */
    invitedBy: z.string().nullable(),
})
export type OrganizationInvitation = z.output<
    typeof organizationInvitationSchema
>

export const organizationInvitationsSchema = z.object({
    items: z.array(organizationInvitationSchema),
    total: z.number().int().nonnegative(),
})
export type OrganizationInvitations = z.output<
    typeof organizationInvitationsSchema
>

/**
 * What the public accept page shows before the recipient commits. `state` is a word the page
 * can act on: only `pending` shows a button, the others say why the link no longer works.
 */
export const organizationInvitationPreviewSchema = z.object({
    organizationName: z.string(),
    organizationSlug: z.string().nullable(),
    email: z.string(),
    role: z.string(),
    roleLabel: z.string(),
    invitedBy: z.string().nullable(),
    expiresAt: z.string(),
    state: organizationInvitationStatusSchema,
})
export type OrganizationInvitationPreview = z.output<
    typeof organizationInvitationPreviewSchema
>

// ─── Inputs ─────────────────────────────────────────────────────────────────

export const organizationCreateBodySchema = z.object({
    name: z.string().trim().min(1).max(80),
    /** Omitted asks identity to derive the slug from the name. */
    slug: organizationSlugSchema.optional(),
})
export type OrganizationCreateBody = z.input<
    typeof organizationCreateBodySchema
>

export const organizationUpdateBodySchema = z
    .object({
        name: z.string().trim().min(1).max(80).optional(),
        slug: organizationSlugSchema.optional(),
    })
    .refine((body) => body.name !== undefined || body.slug !== undefined, {
        message: 'name or slug is required',
    })
export type OrganizationUpdateBody = z.input<
    typeof organizationUpdateBodySchema
>

/**
 * The roles an organization screen may ASSIGN. `owner` is deliberately absent: ownership moves
 * only through the deliberate transfer action, never through a role picker or an invitation.
 */
export const organizationAssignableRoleSchema = z.enum([
    'admin',
    'member',
    'viewer',
])
export type OrganizationAssignableRole = z.output<
    typeof organizationAssignableRoleSchema
>

export const organizationMemberRoleBodySchema = z.object({
    role: organizationAssignableRoleSchema,
})

export const organizationTransferBodySchema = z.object({
    userId: z.string().min(1),
})

export const organizationInvitationCreateBodySchema = z.object({
    email: z.email(),
    role: organizationAssignableRoleSchema,
})
export type OrganizationInvitationCreateBody = z.input<
    typeof organizationInvitationCreateBodySchema
>

/** Long enough that a token cannot be guessed; the service decides what the token still allows. */
export const organizationInvitationTokenSchema = z.string().min(16).max(256)

export const organizationInvitationTokenBodySchema = z.object({
    token: organizationInvitationTokenSchema,
})

// ─── Role bindings ──────────────────────────────────────────────────────────

export const organizationRoleBindingSubjectTypeSchema = z.enum([
    'user',
    'group',
    'service',
])
export type OrganizationRoleBindingSubjectType = z.output<
    typeof organizationRoleBindingSubjectTypeSchema
>

export const organizationRoleBindingScopeTypeSchema = z.enum([
    'organization',
    'project',
    'environment',
    'service',
])
export type OrganizationRoleBindingScopeType = z.output<
    typeof organizationRoleBindingScopeTypeSchema
>

export const organizationRoleBindingRoleSchema = z.enum([
    'owner',
    'admin',
    'member',
    'viewer',
])
export type OrganizationRoleBindingRole = z.output<
    typeof organizationRoleBindingRoleSchema
>

export const organizationRoleBindingSchema = z.object({
    id: z.string(),
    organizationId: z.string(),
    subjectType: organizationRoleBindingSubjectTypeSchema,
    subjectId: z.string(),
    role: organizationRoleBindingRoleSchema,
    roleLabel: z.string(),
    scopeType: organizationRoleBindingScopeTypeSchema,
    scopeId: z.string().nullable(),
    grantedBy: z.string().nullable(),
    createdAt: z.string(),
    updatedAt: z.string(),
})
export type OrganizationRoleBinding = z.output<
    typeof organizationRoleBindingSchema
>

export const organizationRoleBindingsSchema = z.object({
    items: z.array(organizationRoleBindingSchema),
    total: z.number().int().nonnegative(),
})
export type OrganizationRoleBindings = z.output<
    typeof organizationRoleBindingsSchema
>

export const organizationRoleBindingCreateBodySchema = z
    .object({
        subjectType: organizationRoleBindingSubjectTypeSchema,
        subjectId: z.string().trim().min(1).max(256),
        role: organizationRoleBindingRoleSchema,
        scopeType:
            organizationRoleBindingScopeTypeSchema.default('organization'),
        scopeId: z.string().trim().min(1).max(256).nullable().optional(),
    })
    .strict()
    .superRefine((body, ctx) => {
        const scopeId = body.scopeId ?? null
        if (body.scopeType === 'organization' && scopeId !== null) {
            ctx.addIssue({
                code: 'custom',
                path: ['scopeId'],
                message:
                    'organization-scoped bindings must not name a scope id',
            })
        }
        if (body.scopeType !== 'organization' && scopeId === null) {
            ctx.addIssue({
                code: 'custom',
                path: ['scopeId'],
                message: 'a scope id is required for this scope type',
            })
        }
    })
export type OrganizationRoleBindingCreateBody = z.input<
    typeof organizationRoleBindingCreateBodySchema
>

export const organizationRoleBindingListQuerySchema = z.object({
    subjectType: organizationRoleBindingSubjectTypeSchema.optional(),
    subjectId: z.string().min(1).optional(),
    scopeType: organizationRoleBindingScopeTypeSchema.optional(),
    scopeId: z.string().min(1).optional(),
})
export type OrganizationRoleBindingListQuery = z.input<
    typeof organizationRoleBindingListQuerySchema
>

export const organizationEffectiveAccessSourceSchema = z.object({
    kind: z.enum(['membership', 'binding']),
    bindingId: z.string().nullable(),
    subjectType: organizationRoleBindingSubjectTypeSchema.nullable(),
    subjectId: z.string().nullable(),
    role: organizationRoleBindingRoleSchema,
    roleLabel: z.string(),
    scopeType: organizationRoleBindingScopeTypeSchema,
    scopeId: z.string().nullable(),
})
export type OrganizationEffectiveAccessSource = z.output<
    typeof organizationEffectiveAccessSourceSchema
>

export const organizationEffectiveAccessSchema = z.object({
    organizationId: z.string(),
    subjectId: z.string(),
    role: organizationRoleBindingRoleSchema.nullable(),
    roleLabel: z.string().nullable(),
    roleRank: z.number().int(),
    scopeType: organizationRoleBindingScopeTypeSchema,
    scopeId: z.string().nullable(),
    permissions: z.array(z.string()),
    sources: z.array(organizationEffectiveAccessSourceSchema),
})
export type OrganizationEffectiveAccess = z.output<
    typeof organizationEffectiveAccessSchema
>

export const organizationEffectiveAccessQuerySchema = z.object({
    subjectId: z.string().min(1).optional(),
    scopeType: organizationRoleBindingScopeTypeSchema.optional(),
    scopeId: z.string().min(1).optional(),
})
export type OrganizationEffectiveAccessQuery = z.input<
    typeof organizationEffectiveAccessQuerySchema
>

const organizationParams = z.object({
    organizationId: z.string().min(1),
})
const organizationMemberParams = organizationParams.extend({
    userId: z.string().min(1),
})
const organizationInvitationParams = organizationParams.extend({
    invitationId: z.string().min(1),
})
const organizationRoleBindingParams = organizationParams.extend({
    bindingId: z.string().min(1),
})
const organizationTokenParams = z.object({
    token: organizationInvitationTokenSchema,
})

// ─── Refusals ───────────────────────────────────────────────────────────────

type DomainErrorBuilder = Parameters<typeof standardDomainErrorContracts>[0]

/**
 * A conflict the screen words specifically ("that slug is taken", "the last owner cannot
 * leave"). The standard set already declares `CONFLICT`; naming it again with a message is
 * what makes the typed client's refusal readable, and `mergeErrorMap` keeps the last one.
 */
function organizationConflict(e: DomainErrorBuilder, message: string) {
    return e('CONFLICT')
        .message(message)
        .status(409)
        .data(standardDomainErrorPayloadSchema)
}

/** A refusal the BFF can name without guessing identity's exact sentence. */
function organizationForbidden(e: DomainErrorBuilder, message: string) {
    return e('FORBIDDEN')
        .message(message)
        .status(403)
        .data(standardDomainErrorPayloadSchema)
}

// ─── Procedures ─────────────────────────────────────────────────────────────

const contextOps = standard.zod(
    organizationContextSchema,
    'organizationContext'
)
const organizationOps = standard.zod(organizationSummarySchema, 'organization')
const memberOps = standard.zod(organizationMemberSchema, 'organizationMember')
const invitationOps = standard.zod(
    organizationInvitationSchema,
    'organizationInvitation'
)
const invitationPreviewOps = standard.zod(
    organizationInvitationPreviewSchema,
    'organizationInvitationPreview'
)
const roleBindingOps = standard.zod(
    organizationRoleBindingSchema,
    'organizationRoleBinding'
)
const effectiveAccessOps = standard.zod(
    organizationEffectiveAccessSchema,
    'organizationEffectiveAccess'
)

/** The shell/switcher: the active organization, every membership and the caller's powers. */
export const organizationContextContract = contextOps
    .list()
    .path('/organizations/context')
    .input(z.object({}).optional())
    .output(organizationContextSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const bffOrganizationListContract = organizationOps
    .list()
    .path('/organizations')
    .input(z.object({}).optional())
    .output(z.object({ items: z.array(organizationSummarySchema) }))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Create an organization; the creator becomes its owner. */
export const bffOrganizationCreateContract = organizationOps
    .create()
    .path('/organizations')
    .input((b) => b.body(organizationCreateBodySchema))
    .output(organizationSummarySchema)
    .errors((e) => [
        ...standardDomainErrorContracts(e),
        organizationConflict(
            e,
            'an organization with this slug already exists'
        ),
        organizationForbidden(
            e,
            'the identity service refused the new organization'
        ),
    ])
    .build()

/**
 * Make another membership the session's active organization.
 *
 * Params-only, like identity's own route: the organization is the resource, and there is no
 * body. A raw `RouteBuilder` is used because the standard `create()` operation injects an
 * entity-shaped body schema that this action does not accept.
 */
export const organizationSwitchContract = new RouteBuilder({ method: 'POST' })
    .path('/organizations/{organizationId}/switch')
    .input((b) => b.params(organizationParams))
    .output(organizationContextSchema)
    .errors((e) => [
        ...standardDomainErrorContracts(e),
        organizationForbidden(
            e,
            'the caller is not a member of that organization'
        ),
    ])
    .build()

export const bffOrganizationUpdateContract = organizationOps
    .patch()
    .path('/organizations/{organizationId}')
    .input((b) =>
        b.params(organizationParams).body(organizationUpdateBodySchema)
    )
    .output(organizationSummarySchema)
    .errors((e) => [
        ...standardDomainErrorContracts(e),
        organizationConflict(
            e,
            'an organization with this slug already exists'
        ),
        organizationForbidden(e, 'the caller may not change this organization'),
    ])
    .build()

/** Delete an organization. Identity refuses while it still owns resources or is not empty. */
export const bffOrganizationRemoveContract = organizationOps
    .delete()
    .path('/organizations/{organizationId}')
    .input((b) => b.params(organizationParams))
    .output(z.object({ removed: z.literal(true) }))
    .errors((e) => [
        ...standardDomainErrorContracts(e),
        organizationConflict(
            e,
            'the organization still has members or resources'
        ),
        organizationForbidden(e, 'the caller may not delete this organization'),
    ])
    .build()

export const organizationMembersContract = memberOps
    .list()
    .path('/organizations/{organizationId}/members')
    .input((b) => b.params(organizationParams))
    .output(organizationMembersSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Change one member's organization role. The last owner cannot be demoted. */
export const organizationMemberSetRoleContract = memberOps
    .patch()
    .path('/organizations/{organizationId}/members/{userId}')
    .input((b) =>
        b
            .params(organizationMemberParams)
            .body(organizationMemberRoleBodySchema)
    )
    .output(organizationMemberSchema)
    .errors((e) => [
        ...standardDomainErrorContracts(e),
        organizationConflict(e, 'the organization must keep one owner'),
        organizationForbidden(e, 'the caller may not change this member'),
    ])
    .build()

/** Remove another member. The last owner cannot be removed. */
export const organizationMemberRemoveContract = memberOps
    .delete()
    .path('/organizations/{organizationId}/members/{userId}')
    .input((b) => b.params(organizationMemberParams))
    .output(z.object({ removed: z.literal(true) }))
    .errors((e) => [
        ...standardDomainErrorContracts(e),
        organizationConflict(e, 'the organization must keep one owner'),
        organizationForbidden(e, 'the caller may not remove this member'),
    ])
    .build()

/**
 * Leave an organization. The last owner is refused until ownership is transferred.
 *
 * Params-only: leaving acts on the caller's own membership, so there is no body to accept. A raw
 * `RouteBuilder` avoids the member-entity body the standard `create()` operation would inject.
 */
export const organizationMemberLeaveContract = new RouteBuilder({
    method: 'POST',
})
    .path('/organizations/{organizationId}/leave')
    .input((b) => b.params(organizationParams))
    .output(z.object({ left: z.literal(true) }))
    .errors((e) => [
        ...standardDomainErrorContracts(e),
        organizationConflict(
            e,
            'the last owner cannot leave; transfer ownership first'
        ),
    ])
    .build()

/** Hand ownership to another member. Only the current owner may call it. */
export const organizationTransferOwnershipContract = memberOps
    .create()
    .path('/organizations/{organizationId}/transfer')
    .input((b) =>
        b.params(organizationParams).body(organizationTransferBodySchema)
    )
    .output(z.object({ transferred: z.literal(true) }))
    .errors((e) => [
        ...standardDomainErrorContracts(e),
        organizationConflict(
            e,
            'the target is already the owner or is not a member'
        ),
        organizationForbidden(
            e,
            'only the current owner may transfer ownership'
        ),
    ])
    .build()

export const organizationInvitationsContract = invitationOps
    .list()
    .path('/organizations/{organizationId}/invitations')
    .input((b) => b.params(organizationParams))
    .output(organizationInvitationsSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const organizationInvitationCreateContract = invitationOps
    .create()
    .path('/organizations/{organizationId}/invitations')
    .input((b) =>
        b
            .params(organizationParams)
            .body(organizationInvitationCreateBodySchema)
    )
    .output(organizationInvitationSchema)
    .errors((e) => [
        ...standardDomainErrorContracts(e),
        organizationConflict(
            e,
            'the person is already a member or has a pending invitation'
        ),
        organizationForbidden(
            e,
            'the caller may not invite to this organization'
        ),
    ])
    .build()

export const organizationInvitationRevokeContract = invitationOps
    .delete()
    .path('/organizations/{organizationId}/invitations/{invitationId}')
    .input((b) => b.params(organizationInvitationParams))
    .output(z.object({ revoked: z.literal(true) }))
    .errors((e) => [
        ...standardDomainErrorContracts(e),
        organizationForbidden(e, 'the caller may not revoke this invitation'),
    ])
    .build()

/** Rotate the token, extend expiry and mail a pending or expired invitation again. */
export const organizationInvitationResendContract = invitationOps
    .create()
    .path('/organizations/{organizationId}/invitations/{invitationId}/resend')
    .input((b) => b.params(organizationInvitationParams).body(z.object({})))
    .output(
        z.object({
            invitation: organizationInvitationSchema,
            /** Shown once; nothing can read it back. */
            token: z.string(),
            emailDelivered: z.boolean(),
            emailReason: z.string().nullable(),
        })
    )
    .errors((e) => [
        ...standardDomainErrorContracts(e),
        organizationForbidden(e, 'the caller may not resend this invitation'),
    ])
    .build()

/**
 * PUBLIC. The recipient has no account yet: the single-use, expiring token in the link is the
 * credential. The answer names only what the accept page greets the person with.
 */
export const organizationInvitationPreviewContract = invitationPreviewOps
    .read()
    .path('/organizations/invitations/preview/{token}')
    .input((b) => b.params(organizationTokenParams))
    .output(organizationInvitationPreviewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Spend the token as the signed-in caller and join the organization. */
export const organizationInvitationAcceptContract = invitationOps
    .create()
    .path('/organizations/invitations/accept')
    .input((b) => b.body(organizationInvitationTokenBodySchema))
    .output(
        z.object({
            accepted: z.literal(true),
            /** The organization the caller just joined, when identity names it. */
            organizationId: z.string().nullable(),
        })
    )
    .errors((e) => [
        ...standardDomainErrorContracts(e),
        organizationConflict(e, 'the caller is already a member'),
    ])
    .build()

/** Decline an invitation addressed to the signed-in caller's email. */
export const organizationInvitationDeclineContract = invitationOps
    .create()
    .path('/organizations/invitations/decline')
    .input((b) => b.body(organizationInvitationTokenBodySchema))
    .output(z.object({ declined: z.literal(true) }))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

// ─── Role binding procedures ────────────────────────────────────────────────

export const organizationRoleBindingsContract = roleBindingOps
    .list()
    .path('/organizations/{organizationId}/role-bindings')
    .input((b) =>
        b
            .params(organizationParams)
            .query(organizationRoleBindingListQuerySchema)
    )
    .output(organizationRoleBindingsSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Bind a role to a subject at a scope. Identity enforces the rank ceiling and scope ownership. */
export const organizationRoleBindingCreateContract = roleBindingOps
    .create()
    .path('/organizations/{organizationId}/role-bindings')
    .input((b) =>
        b
            .params(organizationParams)
            .body(organizationRoleBindingCreateBodySchema)
    )
    .output(organizationRoleBindingSchema)
    .errors((e) => [
        ...standardDomainErrorContracts(e),
        organizationConflict(e, 'an identical role binding already exists'),
        organizationForbidden(e, 'the caller may not grant this role binding'),
    ])
    .build()

export const organizationRoleBindingRemoveContract = roleBindingOps
    .delete()
    .path('/organizations/{organizationId}/role-bindings/{bindingId}')
    .input((b) => b.params(organizationRoleBindingParams))
    .output(z.object({ removed: z.literal(true) }))
    .errors((e) => [
        ...standardDomainErrorContracts(e),
        organizationForbidden(e, 'the caller may not remove this role binding'),
    ])
    .build()

/** Resolve the subject's effective org role and scoped permissions at a target context. */
export const organizationEffectiveAccessContract = effectiveAccessOps
    .list()
    .path('/organizations/{organizationId}/effective-access')
    .input((b) =>
        b
            .params(organizationParams)
            .query(organizationEffectiveAccessQuerySchema)
    )
    .output(organizationEffectiveAccessSchema)
    .errors((e) => [
        ...standardDomainErrorContracts(e),
        organizationForbidden(
            e,
            'the caller may not inspect this effective access'
        ),
    ])
    .build()

// ─── Service accounts ───────────────────────────────────────────────────────

export const organizationServiceAccountStatusSchema = z.enum([
    'active',
    'revoked',
])
export type OrganizationServiceAccountStatus = z.output<
    typeof organizationServiceAccountStatusSchema
>

export const organizationServiceAccountScopeTypeSchema = z.enum([
    'project',
    'group',
    'environment',
])
export type OrganizationServiceAccountScopeType = z.output<
    typeof organizationServiceAccountScopeTypeSchema
>

export const organizationServiceAccountTokenSchema = z.object({
    id: z.string(),
    serviceAccountId: z.string(),
    name: z.string().nullable(),
    tokenPrefix: z.string(),
    role: z.string(),
    roleLabel: z.string(),
    expiresAt: z.string(),
    revokedAt: z.string().nullable(),
    rotatedFromId: z.string().nullable(),
    rotatedToId: z.string().nullable(),
    lastUsedAt: z.string().nullable(),
    createdAt: z.string(),
})
export type OrganizationServiceAccountToken = z.output<
    typeof organizationServiceAccountTokenSchema
>

export const organizationServiceAccountMembershipSchema = z.object({
    id: z.string(),
    scopeType: organizationServiceAccountScopeTypeSchema,
    scopeId: z.string(),
    role: z.string(),
    roleLabel: z.string(),
    createdAt: z.string(),
})
export type OrganizationServiceAccountMembership = z.output<
    typeof organizationServiceAccountMembershipSchema
>

/** One service account as the screen reads it. Tokens/raw hashes never appear here. */
export const organizationServiceAccountSchema = z.object({
    id: z.string(),
    organizationId: z.string(),
    name: z.string(),
    description: z.string().nullable(),
    role: z.string(),
    roleLabel: z.string(),
    status: organizationServiceAccountStatusSchema,
    createdBy: z.string().nullable(),
    expiresAt: z.string().nullable(),
    revokedAt: z.string().nullable(),
    createdAt: z.string(),
    updatedAt: z.string(),
    tokens: z.array(organizationServiceAccountTokenSchema),
    memberships: z.array(organizationServiceAccountMembershipSchema),
})
export type OrganizationServiceAccount = z.output<
    typeof organizationServiceAccountSchema
>

export const organizationServiceAccountsSchema = z.object({
    items: z.array(organizationServiceAccountSchema),
    total: z.number().int().nonnegative(),
})
export type OrganizationServiceAccounts = z.output<
    typeof organizationServiceAccountsSchema
>

export const organizationServiceAccountIssuedTokenSchema = z.object({
    /** Raw bearer token, shown once. Never present on an account/token read. */
    token: z.string(),
    tokenId: z.string(),
    tokenPrefix: z.string(),
    tokenMetadata: organizationServiceAccountTokenSchema,
})
export type OrganizationServiceAccountIssuedToken = z.output<
    typeof organizationServiceAccountIssuedTokenSchema
>

export const organizationServiceAccountRotatedTokenSchema = z.object({
    token: z.string(),
    tokenId: z.string(),
    tokenPrefix: z.string(),
    tokenMetadata: organizationServiceAccountTokenSchema,
    rotated: organizationServiceAccountTokenSchema,
})
export type OrganizationServiceAccountRotatedToken = z.output<
    typeof organizationServiceAccountRotatedTokenSchema
>

export const organizationServiceAccountMembershipInputSchema = z
    .object({
        scopeType: organizationServiceAccountScopeTypeSchema,
        scopeId: z.string().trim().min(1).max(256),
        role: z.string().trim().min(1).max(64),
    })
    .strict()

export const organizationServiceAccountCreateBodySchema = z
    .object({
        name: z.string().trim().min(1).max(80),
        description: z.string().trim().max(500).nullable().optional(),
        role: z.string().trim().min(1).max(64),
        expiresInDays: z.number().int().min(1).max(365).optional(),
        memberships: z
            .array(organizationServiceAccountMembershipInputSchema)
            .max(50)
            .optional(),
    })
    .strict()
export type OrganizationServiceAccountCreateBody = z.input<
    typeof organizationServiceAccountCreateBodySchema
>

export const organizationServiceAccountMintTokenBodySchema = z
    .object({
        name: z.string().trim().min(1).max(100).nullable().optional(),
        expiresInDays: z.number().int().min(1).max(365).optional(),
    })
    .strict()
export type OrganizationServiceAccountMintTokenBody = z.input<
    typeof organizationServiceAccountMintTokenBodySchema
>

export const organizationServiceAccountRotateTokenBodySchema = z
    .object({
        expiresInDays: z.number().int().min(1).max(365).optional(),
        overlapHours: z.number().int().min(1).max(72).optional(),
    })
    .strict()
export type OrganizationServiceAccountRotateTokenBody = z.input<
    typeof organizationServiceAccountRotateTokenBodySchema
>

const serviceAccountParams = organizationParams.extend({
    accountId: z.string().min(1),
})
const serviceAccountTokenParams = serviceAccountParams.extend({
    tokenId: z.string().min(1),
})

const serviceAccountOps = standard.zod(
    organizationServiceAccountSchema,
    'organizationServiceAccount'
)
const serviceAccountTokenOps = standard.zod(
    organizationServiceAccountTokenSchema,
    'organizationServiceAccountToken'
)

export const bffOrganizationServiceAccountsListContract = serviceAccountOps
    .list()
    .path('/organizations/{organizationId}/service-accounts')
    .input((b) => b.params(organizationParams))
    .output(organizationServiceAccountsSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const organizationServiceAccountGetContract = serviceAccountOps
    .read({ idFieldName: 'accountId' })
    .path('/organizations/{organizationId}/service-accounts/{accountId}')
    .input((b) => b.params(serviceAccountParams))
    .output(organizationServiceAccountSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const organizationServiceAccountCreateContract = serviceAccountOps
    .create({ bodySchema: organizationServiceAccountCreateBodySchema })
    .path('/organizations/{organizationId}/service-accounts')
    .input((b) =>
        b
            .params(organizationParams)
            .body(organizationServiceAccountCreateBodySchema)
    )
    .output(organizationServiceAccountSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const organizationServiceAccountRevokeContract = serviceAccountOps
    .delete({ idFieldName: 'accountId' })
    .path('/organizations/{organizationId}/service-accounts/{accountId}')
    .input((b) => b.params(serviceAccountParams))
    .output(z.object({ revoked: z.literal(true) }))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const organizationServiceAccountMintTokenContract =
    serviceAccountTokenOps
        .create({ bodySchema: organizationServiceAccountMintTokenBodySchema })
        .path(
            '/organizations/{organizationId}/service-accounts/{accountId}/tokens'
        )
        .input((b) =>
            b
                .params(serviceAccountParams)
                .body(organizationServiceAccountMintTokenBodySchema)
        )
        .output(organizationServiceAccountIssuedTokenSchema)
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

export const organizationServiceAccountRotateTokenContract =
    serviceAccountTokenOps
        .create({
            bodySchema: organizationServiceAccountRotateTokenBodySchema,
        })
        .path(
            '/organizations/{organizationId}/service-accounts/{accountId}/tokens/{tokenId}/rotate'
        )
        .input((b) =>
            b
                .params(serviceAccountTokenParams)
                .body(organizationServiceAccountRotateTokenBodySchema)
        )
        .output(organizationServiceAccountRotatedTokenSchema)
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

export const organizationServiceAccountRevokeTokenContract =
    serviceAccountTokenOps
        .delete({ idFieldName: 'tokenId' })
        .path(
            '/organizations/{organizationId}/service-accounts/{accountId}/tokens/{tokenId}'
        )
        .input((b) => b.params(serviceAccountTokenParams))
        .output(z.object({ revoked: z.literal(true) }))
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

export const organizationsContract = oc.router({
    context: organizationContextContract,
    list: bffOrganizationListContract,
    create: bffOrganizationCreateContract,
    switch: organizationSwitchContract,
    update: bffOrganizationUpdateContract,
    remove: bffOrganizationRemoveContract,
    members: organizationMembersContract,
    memberSetRole: organizationMemberSetRoleContract,
    memberRemove: organizationMemberRemoveContract,
    memberLeave: organizationMemberLeaveContract,
    transferOwnership: organizationTransferOwnershipContract,
    invitations: organizationInvitationsContract,
    invitationCreate: organizationInvitationCreateContract,
    invitationRevoke: organizationInvitationRevokeContract,
    invitationResend: organizationInvitationResendContract,
    invitationPreview: organizationInvitationPreviewContract,
    invitationAccept: organizationInvitationAcceptContract,
    invitationDecline: organizationInvitationDeclineContract,
    roleBindings: organizationRoleBindingsContract,
    roleBindingCreate: organizationRoleBindingCreateContract,
    roleBindingRemove: organizationRoleBindingRemoveContract,
    effectiveAccess: organizationEffectiveAccessContract,
    serviceAccounts: oc.router({
        list: bffOrganizationServiceAccountsListContract,
        get: organizationServiceAccountGetContract,
        create: organizationServiceAccountCreateContract,
        revoke: organizationServiceAccountRevokeContract,
        mintToken: organizationServiceAccountMintTokenContract,
        rotateToken: organizationServiceAccountRotateTokenContract,
        revokeToken: organizationServiceAccountRevokeTokenContract,
    }),
})

export type OrganizationsContract = typeof organizationsContract
