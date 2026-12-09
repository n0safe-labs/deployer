import z from 'zod/v4'

import {
    RouteBuilder,
    standard,
    standardDomainErrorContracts,
    ZodPluginTransformer,
} from '@deployer/orpc-utils'

import {
    organizationInvitationPreviewSchema,
    organizationInvitationSchema,
    organizationInvitationStatusSchema,
    organizationMemberSchema,
    organizationRoleSchema,
    organizationSchema,
    organizationSwitchResultSchema,
} from './schema'

const organizationOps = standard.zod(organizationSchema, 'organization')
const memberOps = standard.zod(organizationMemberSchema, 'organizationMember')
const invitationOps = standard.zod(
    organizationInvitationSchema,
    'organizationInvitation'
)

const organizationIdParams = z.object({ organizationId: z.string().min(1) })

const organizationIdPath = '/organizations/{organizationId}'

const createBody = z
    .object({
        name: z.string().trim().min(1).max(80),
        /** Derived from `name` when omitted; `^[a-z0-9]+(?:-[a-z0-9]+)*$`. */
        slug: z.string().trim().min(2).max(48).optional(),
        logo: z.string().max(2048).nullable().optional(),
    })
    .strict()

const updateBody = z
    .object({
        name: z.string().trim().min(1).max(80).optional(),
        slug: z.string().trim().min(2).max(48).optional(),
        logo: z.string().max(2048).nullable().optional(),
    })
    .strict()

/** Every organization the caller can enter: their memberships, or every tenant for a platform administrator. */
export const organizationListContract = organizationOps
    .list()
    .path('/organizations')
    .output(
        z.object({
            data: z.array(organizationSchema),
            /** The session's active tenant; null for a session that never switched. */
            activeOrganizationId: z.string().nullable(),
        })
    )
    .tags('Organizations')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * Create an organization.
 *
 * The caller becomes its `owner` in the SAME transaction, so an organization can
 * never exist for a moment without someone responsible for it.
 */
export const organizationCreateContract = organizationOps
    .create({ bodySchema: createBody })
    .path('/organizations')
    .input((b) => b.body(createBody))
    .output(organizationSchema)
    .tags('Organizations')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Read one organization. Membership (or platform administration) is checked in the service. */
export const organizationGetContract = organizationOps
    .read({ idFieldName: 'organizationId' })
    .path(organizationIdPath)
    .input((b) => b.params(organizationIdParams))
    .output(organizationSchema)
    .tags('Organizations')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Rename, re-slug or re-logo an organization. `owner`/`admin` only. */
export const organizationUpdateContract = organizationOps
    .patch({ idFieldName: 'organizationId', bodySchema: updateBody })
    .path(organizationIdPath)
    .input((b) => b.params(organizationIdParams).body(updateBody))
    .output(organizationSchema)
    .tags('Organizations')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Delete an organization. `owner` only, and a critical step-up. */
export const organizationRemoveContract = organizationOps
    .delete({ idFieldName: 'organizationId' })
    .path(organizationIdPath)
    .input((b) => b.params(organizationIdParams))
    .output(z.object({ deleted: z.literal(true) }))
    .tags('Organizations')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * Make one organization the active one for the CALLER'S current session.
 *
 * The session id comes from the actor, never from the input: a caller cannot move
 * another session's context. Params-only: a `standard.create()` builder would
 * default the body to the entity, which this action does not accept.
 */
export const organizationSwitchContextContract = new RouteBuilder({
    method: 'POST',
    path: '/organizations/{organizationId}/switch',
    use: new ZodPluginTransformer(),
    input: z.undefined(),
})
    .input((b) => b.params(organizationIdParams))
    .output(organizationSwitchResultSchema)
    .tags('Organizations')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Every member of one organization. Membership is required. */
export const organizationMembersListContract = memberOps
    .list()
    .path('/organizations/{organizationId}/members')
    .input((b) => b.params(organizationIdParams))
    .output(z.object({ data: z.array(organizationMemberSchema) }))
    .tags('Organization members')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const setMemberRoleBody = z
    .object({ role: organizationRoleSchema })
    .strict()

const memberParams = z.object({
    organizationId: z.string().min(1),
    userId: z.string().min(1),
})

/**
 * Change a member's role.
 *
 * `owner` is never a valid target here: ownership moves only through the deliberate
 * `transferOwnership` action, which demotes the old owner in the same transaction.
 */
export const organizationMembersSetRoleContract = memberOps
    .update({ idFieldName: 'userId', bodySchema: setMemberRoleBody })
    .path('/organizations/{organizationId}/members/{userId}')
    .input((b) =>
        b
            .params(memberParams)
            .body(setMemberRoleBody)
    )
    .output(organizationMemberSchema)
    .tags('Organization members')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Remove someone else. Nobody removes themselves through this route: use `leave`. */
export const organizationMembersRemoveContract = memberOps
    .delete({ idFieldName: 'userId' })
    .path('/organizations/{organizationId}/members/{userId}')
    .input((b) => b.params(memberParams))
    .output(z.object({ removed: z.literal(true) }))
    .tags('Organization members')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Leave an organization. The last owner is refused; ownership must be transferred first. */
export const organizationMembersLeaveContract = new RouteBuilder({
    method: 'DELETE',
    path: '/organizations/{organizationId}/leave',
    use: new ZodPluginTransformer(),
    input: z.undefined(),
})
    .input((b) => b.params(organizationIdParams))
    .output(z.object({ left: z.literal(true) }))
    .tags('Organization members')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const transferOwnershipBody = z
    .object({ userId: z.string().min(1) })
    .strict()

/** Hand ownership to an existing member; the caller is demoted to `admin` in the same transaction. */
export const organizationMembersTransferOwnershipContract = memberOps
    .create({ bodySchema: transferOwnershipBody })
    .path('/organizations/{organizationId}/transfer-ownership')
    .input((b) => b.params(organizationIdParams).body(transferOwnershipBody))
    .output(z.object({ transferred: z.literal(true) }))
    .tags('Organization members')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const invitationParams = z.object({
    organizationId: z.string().min(1),
    invitationId: z.string().min(1),
})

const createInvitationBody = z
    .object({
        email: z.email(),
        role: organizationRoleSchema,
    })
    .strict()

/** The invitation ledger of one organization. Membership is required; tokens never appear. */
export const organizationInvitationsListContract = invitationOps
    .list()
    .path('/organizations/{organizationId}/invitations')
    .input((b) =>
        b.params(organizationIdParams).query(
            z.object({
                status: organizationInvitationStatusSchema.optional(),
            })
        )
    )
    .output(z.object({ data: z.array(organizationInvitationSchema) }))
    .tags('Organization invitations')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * Invite someone to an organization (`admin`+).
 *
 * The token is returned ONCE, exactly like the platform invitation. An email that
 * already has an ACCOUNT is allowed: the person signs in and accepts; only an email
 * that is already a MEMBER is refused.
 */
export const organizationInvitationsCreateContract = invitationOps
    .create({ bodySchema: createInvitationBody })
    .path('/organizations/{organizationId}/invitations')
    .input((b) =>
        b.params(organizationIdParams).body(createInvitationBody)
    )
    .output(
        z.object({
            invitation: organizationInvitationSchema,
            /** Shown once; the row stores only its SHA-256 digest. */
            token: z.string(),
            emailDelivered: z.boolean(),
            emailReason: z.string().nullable(),
        })
    )
    .tags('Organization invitations')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Retire a pending invitation (`admin`+). */
export const organizationInvitationsRevokeContract = invitationOps
    .delete({ idFieldName: 'invitationId' })
    .path('/organizations/{organizationId}/invitations/{invitationId}')
    .input((b) => b.params(invitationParams))
    .output(z.object({ revoked: z.literal(true) }))
    .tags('Organization invitations')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * What the recipient sees before accepting. PUBLIC: the hashed, single-use,
 * expiring token IS the credential, and the answer is only what the accept page
 * needs to greet the person.
 */
export const organizationInvitationsPreviewContract = invitationOps
    .list()
    .path('/organizations/invitations/preview')
    .input((b) => b.query(z.object({ token: z.string().min(16) })))
    .output(organizationInvitationPreviewSchema)
    .tags('Organization invitations')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const tokenBody = z.object({ token: z.string().min(16) }).strict()

/**
 * Accept an organization invitation as the signed-in account the invitation names.
 *
 * Authenticated on purpose (unlike the platform invitation): the account already
 * exists, and accepting attaches THAT account to the organization.
 */
export const organizationInvitationsAcceptContract = invitationOps
    .create({ bodySchema: tokenBody })
    .path('/organizations/invitations/accept')
    .input((b) => b.body(tokenBody))
    .output(
        z.object({
            organizationId: z.string(),
            role: organizationRoleSchema,
        })
    )
    .tags('Organization invitations')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Decline an organization invitation as the signed-in account it names. */
export const organizationInvitationsDeclineContract = invitationOps
    .create({ bodySchema: tokenBody })
    .path('/organizations/invitations/decline')
    .input((b) => b.body(tokenBody))
    .output(z.object({ declined: z.literal(true) }))
    .tags('Organization invitations')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()
