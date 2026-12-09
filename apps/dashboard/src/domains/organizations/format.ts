import type { OrganizationInvitationStatus } from '@deployer/bff-contracts/modules/organizations'

/**
 * The Organizations screens' pure wording: role labels and descriptions, invitation state words
 * and the slug preview shown while creating an organization. No React, so it has a spec.
 */

export const ASSIGNABLE_ORGANIZATION_ROLES = [
    'admin',
    'member',
    'viewer',
] as const

export type AssignableOrganizationRole =
    (typeof ASSIGNABLE_ORGANIZATION_ROLES)[number]

const ROLE_LABELS: Readonly<Record<string, string>> = {
    owner: 'Owner',
    admin: 'Admin',
    member: 'Member',
    viewer: 'Viewer',
}

const ROLE_DESCRIPTIONS: Readonly<Record<string, string>> = {
    owner: 'Owns the organization. Can transfer ownership and delete it.',
    admin: 'Runs the organization day to day: members, roles and invitations. Cannot transfer ownership or delete it.',
    member: "Works in the organization's projects. Cannot manage members or invitations.",
    viewer: "Read-only access to the organization's projects.",
}

/** The sentence-case word for a role slug; an unknown custom slug is humanised, not printed raw. */
export function organizationRoleLabel(role: string): string {
    const normalized = role.trim().toLowerCase()
    const known = ROLE_LABELS[normalized]
    if (known !== undefined) return known
    if (normalized === '') return 'Member'
    const spaced = normalized.replace(/[-_]+/g, ' ')
    return spaced.charAt(0).toUpperCase() + spaced.slice(1)
}

/** What the role can do, in one sentence. An unknown custom role says only that it is custom. */
export function organizationRoleDescription(role: string): string {
    const normalized = role.trim().toLowerCase()
    return (
        ROLE_DESCRIPTIONS[normalized] ??
        'A role defined for this organization. Its permissions are managed where the role is defined.'
    )
}

/**
 * Whether a role may be chosen in a picker or an invitation.
 *
 * `owner` is deliberately absent from the contract's assignable set: ownership moves only through
 * the explicit transfer action. This is the contract's vocabulary, not a capability check.
 */
export function isAssignableOrganizationRole(
    role: string
): role is AssignableOrganizationRole {
    return (ASSIGNABLE_ORGANIZATION_ROLES as readonly string[]).includes(role)
}

export interface OrganizationRoleOption {
    value: AssignableOrganizationRole
    label: string
    description: string
}

export const ASSIGNABLE_ORGANIZATION_ROLE_OPTIONS: readonly OrganizationRoleOption[] =
    ASSIGNABLE_ORGANIZATION_ROLES.map((role) => ({
        value: role,
        label: organizationRoleLabel(role),
        description: organizationRoleDescription(role),
    }))

const INVITATION_STATUS_LABELS: Readonly<
    Record<OrganizationInvitationStatus, string>
> = {
    pending: 'Pending',
    accepted: 'Accepted',
    declined: 'Declined',
    revoked: 'Revoked',
    expired: 'Expired',
}

const INVITATION_STATUS_HINTS: Readonly<
    Record<OrganizationInvitationStatus, string>
> = {
    pending:
        'Waiting for the person to accept. The link still works until it expires.',
    accepted: 'The person accepted and is a member of the organization.',
    declined:
        'The person declined. Invite them again if they change their mind.',
    revoked:
        'An owner or admin withdrew it. The link no longer works and the address can be invited again.',
    expired:
        'The link ran out before it was used. Send a new invitation to try again.',
}

export function invitationStatusLabel(
    status: OrganizationInvitationStatus
): string {
    return INVITATION_STATUS_LABELS[status]
}

export function invitationStatusHint(
    status: OrganizationInvitationStatus
): string {
    return INVITATION_STATUS_HINTS[status]
}

/** The same shape `organizationSlugSchema` accepts in `@deployer/bff-contracts`. */
export const ORGANIZATION_SLUG_PATTERN = /^[a-z0-9][a-z0-9-]*$/

export function isValidOrganizationSlug(slug: string): boolean {
    return (
        slug.length >= 2 &&
        slug.length <= 64 &&
        ORGANIZATION_SLUG_PATTERN.test(slug)
    )
}

/**
 * The slug a name would become: lowercase, accents folded, runs of unsupported characters
 * collapsed to `-`, leading/trailing rules removed, capped at the contract's 64 characters.
 * `''` when the result could not satisfy the contract (too short, nothing usable).
 */
export function organizationSlugPreview(name: string): string {
    const slug = name
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 64)
        .replace(/-+$/g, '')
    return isValidOrganizationSlug(slug) ? slug : ''
}
