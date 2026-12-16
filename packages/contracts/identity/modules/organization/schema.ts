import z from 'zod/v4'

/**
 * The role ladder inside an organization.
 *
 * Deliberately separate from the platform roles (`user`, `admin`, `superAdmin`): an
 * organization owner administers ONE tenant, never the platform. The ranks are fixed
 * here so the contract, the rules and the UI agree on the order.
 */
export const organizationRoleSchema = z.enum([
    'owner',
    'admin',
    'member',
    'viewer',
])

export type OrganizationRole = z.infer<typeof organizationRoleSchema>

/**
 * One organization as the caller sees it.
 *
 * `role` is the CALLER's effective role in that organization. `memberCount` is the
 * live membership count, not the number of rows an invitation may add later.
 */
export const organizationSchema = z.object({
    id: z.string(),
    name: z.string(),
    slug: z.string(),
    logo: z.string().nullable(),
    role: organizationRoleSchema,
    memberCount: z.number().int().nonnegative(),
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
})

export type Organization = z.infer<typeof organizationSchema>

/** One member of an organization, joined with the account it names. */
export const organizationMemberSchema = z.object({
    userId: z.string(),
    email: z.email(),
    name: z.string(),
    role: organizationRoleSchema,
    /** The membership row's `createdAt`: when the person joined this organization. */
    joinedAt: z.coerce.date(),
})

export type OrganizationMember = z.infer<typeof organizationMemberSchema>

/**
 * Where an invitation stands.
 *
 * Stored as `status`, but `expired` is DERIVED on read from `expiresAt`: a clock is
 * not a mutation, so a pending row that passes its deadline reads as expired without
 * a worker rewriting rows.
 */
export const organizationInvitationStatusSchema = z.enum([
    'pending',
    'accepted',
    'declined',
    'revoked',
    'expired',
])

export type OrganizationInvitationStatus = z.infer<
    typeof organizationInvitationStatusSchema
>

/** An invitation as a list returns it. The token and its hash never appear. */
export const organizationInvitationSchema = z.object({
    id: z.string(),
    email: z.email(),
    role: organizationRoleSchema,
    status: organizationInvitationStatusSchema,
    expiresAt: z.coerce.date(),
    /** The inviter's account email; null when that account no longer exists. */
    invitedByEmail: z.email().nullable(),
    createdAt: z.coerce.date(),
})

export type OrganizationInvitation = z.infer<
    typeof organizationInvitationSchema
>

/** What switching the active organization answers. */
export const organizationSwitchResultSchema = z.object({
    organization: organizationSchema,
    role: organizationRoleSchema,
})

export type OrganizationSwitchResult = z.infer<
    typeof organizationSwitchResultSchema
>

/** What a recipient sees before spending an invitation: enough to greet, nothing secret. */
export const organizationInvitationPreviewSchema = z.object({
    organizationName: z.string(),
    organizationSlug: z.string(),
    email: z.email(),
    role: organizationRoleSchema,
    status: organizationInvitationStatusSchema,
    expiresAt: z.coerce.date(),
})

export type OrganizationInvitationPreview = z.infer<
    typeof organizationInvitationPreviewSchema
>

// ─── Role bindings ──────────────────────────────────────────────────────────

export const organizationRoleBindingSubjectTypeSchema = z.enum([
    'user',
    'group',
    'service',
])

export type OrganizationRoleBindingSubjectType = z.infer<
    typeof organizationRoleBindingSubjectTypeSchema
>

export const organizationRoleBindingScopeTypeSchema = z.enum([
    'organization',
    'project',
    'environment',
    'service',
])

export type OrganizationRoleBindingScopeType = z.infer<
    typeof organizationRoleBindingScopeTypeSchema
>

/** One persisted role binding. `scopeId` is null only for organization scope. */
export const organizationRoleBindingSchema = z.object({
    id: z.string(),
    organizationId: z.string(),
    subjectType: organizationRoleBindingSubjectTypeSchema,
    subjectId: z.string(),
    role: organizationRoleSchema,
    scopeType: organizationRoleBindingScopeTypeSchema,
    scopeId: z.string().nullable(),
    grantedBy: z.string().nullable(),
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
})

export type OrganizationRoleBinding = z.infer<
    typeof organizationRoleBindingSchema
>

/** The organization capability vocabulary the effective-access answer speaks. */
export const organizationPermissionSchema = z.enum([
    'organization:read',
    'organization:update',
    'organization:delete',
    'organization:members:manage',
    'organization:invitations:manage',
    'organization:role-bindings:manage',
    'organization:ownership:transfer',
    'project:read',
    'project:write',
])

export type OrganizationPermission = z.infer<
    typeof organizationPermissionSchema
>

/** Where one contributing grant came from (the membership row or one binding). */
export const organizationEffectiveAccessSourceSchema = z.object({
    kind: z.enum(['membership', 'binding']),
    bindingId: z.string().nullable(),
    subjectType: organizationRoleBindingSubjectTypeSchema.nullable(),
    subjectId: z.string().nullable(),
    role: organizationRoleSchema,
    scopeType: organizationRoleBindingScopeTypeSchema,
    scopeId: z.string().nullable(),
})

export type OrganizationEffectiveAccessSource = z.infer<
    typeof organizationEffectiveAccessSourceSchema
>

/**
 * What one subject effectively holds at a target scope.
 *
 * `role` is null when neither membership nor an applicable binding grants one;
 * `roleRank` is then -1 and `permissions` is empty. `scopeType`/`scopeId` echo
 * the queried target, never the winning binding's narrower scope.
 */
export const organizationEffectiveAccessSchema = z.object({
    organizationId: z.string(),
    subjectId: z.string(),
    role: organizationRoleSchema.nullable(),
    roleRank: z.number().int(),
    scopeType: organizationRoleBindingScopeTypeSchema,
    scopeId: z.string().nullable(),
    permissions: z.array(organizationPermissionSchema),
    sources: z.array(organizationEffectiveAccessSourceSchema),
})

export type OrganizationEffectiveAccess = z.infer<
    typeof organizationEffectiveAccessSchema
>
