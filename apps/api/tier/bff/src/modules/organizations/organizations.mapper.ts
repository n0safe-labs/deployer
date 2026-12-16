import { isPlatformAdministrator } from '@deployer/auth/authz'
import type {
    OrganizationCapabilities,
    OrganizationContext,
    OrganizationEffectiveAccess,
    OrganizationInvitation,
    OrganizationInvitationPreview,
    OrganizationInvitationStatus,
    OrganizationMember,
    OrganizationRoleBinding,
    OrganizationRoleBindingRole,
    OrganizationRoleBindingScopeType,
    OrganizationRoleBindingSubjectType,
    OrganizationSummary,
} from '@deployer/bff-contracts/modules/organizations'

/**
 * The pure half of the Organizations module: identity rows in, screen shapes out.
 *
 * Inputs are written structurally and dates as `Date | string`: the identity contract types a
 * date as `Date`, but over HTTP it arrives as the ISO string, so every mapper accepts both. No
 * Effect and no Nest here, so each rule below has a spec that needs no runtime.
 */

export type DateLike = Date | string

function iso(value: DateLike): string {
    const date = new Date(value)
    return Number.isNaN(date.getTime()) ? String(value) : date.toISOString()
}

function isoOrNull(value: DateLike | null | undefined): string | null {
    return value === null || value === undefined ? null : iso(value)
}

// ── Roles and capabilities ──────────────────────────────────────────────────

const ROLE_LABELS: Readonly<Record<string, string>> = {
    owner: 'Owner',
    admin: 'Admin',
    member: 'Member',
    viewer: 'Viewer',
}

function humanizeRole(role: string): string {
    const spaced = role.replace(/[-_]/g, ' ')
    return spaced.charAt(0).toUpperCase() + spaced.slice(1)
}

/** The role slug as the screen reads it; an empty role is the least privileged one. */
export function organizationRoleOf(role: string | null | undefined): string {
    const trimmed = role?.trim().toLowerCase() ?? ''
    return trimmed === '' ? 'member' : trimmed
}

/** The catalogue wording when the slug is known, a humanised slug otherwise. */
export function organizationRoleLabelOf(
    role: string | null | undefined
): string {
    const normalized = organizationRoleOf(role)
    return ROLE_LABELS[normalized] ?? humanizeRole(normalized)
}

const NO_CAPABILITIES: OrganizationCapabilities = {
    canManage: false,
    canInvite: false,
    canTransfer: false,
    canDelete: false,
}

const OWNER_CAPABILITIES: OrganizationCapabilities = {
    canManage: true,
    canInvite: true,
    canTransfer: true,
    canDelete: true,
}

/** An admin runs the organization day to day but cannot hand it over or delete it. */
const ADMIN_CAPABILITIES: OrganizationCapabilities = {
    canManage: true,
    canInvite: true,
    canTransfer: false,
    canDelete: false,
}

const CAPABILITIES_BY_ROLE: Readonly<Record<string, OrganizationCapabilities>> =
    {
        owner: OWNER_CAPABILITIES,
        admin: ADMIN_CAPABILITIES,
        member: NO_CAPABILITIES,
    }

/**
 * What the caller may do in the active organization.
 *
 * A platform administrator holds every capability whatever their organization role: they can
 * already reach the organization as platform staff, and hiding the controls would make the
 * screen lie about a power identity grants. Every other role is mapped strictly, and an
 * unrecognised role gets nothing (fail closed) — identity still enforces on each write.
 */
export function organizationCapabilitiesOf(
    role: string | null | undefined,
    platformRole: string | null | undefined
): OrganizationCapabilities {
    if (isPlatformAdministrator(platformRole)) return { ...OWNER_CAPABILITIES }
    return {
        ...(CAPABILITIES_BY_ROLE[organizationRoleOf(role)] ?? NO_CAPABILITIES),
    }
}

// ── Organizations ───────────────────────────────────────────────────────────

/** One membership as identity lists it (the fields this module reads). */
export interface OrganizationRow {
    id: string
    name: string
    slug: string
    /** The caller's role in the organization. */
    role?: string | null
    memberCount?: number | null
}

/** The identity list answer: the memberships plus the session's active tenant. */
export interface OrganizationListAnswer {
    data: readonly OrganizationRow[]
    /** `null` for a session that never switched, not "pick one". */
    activeOrganizationId: string | null
}

export function toOrganization(
    row: OrganizationRow,
    memberCount?: number
): OrganizationSummary {
    return {
        id: row.id,
        name: row.name,
        slug: row.slug,
        role: organizationRoleOf(row.role),
        roleLabel: organizationRoleLabelOf(row.role),
        memberCount: memberCount ?? row.memberCount ?? null,
    }
}

/**
 * The active organization: an id the switch just wrote wins (it is the fresh claim), then the
 * session's own claim, then the first membership only when identity says the session has none.
 * `null` means the caller belongs to no organization, never "the first one is probably right".
 */
export function activeOrganizationIdOf(
    answer: OrganizationListAnswer,
    explicit?: string | null
): string | null {
    if (explicit !== undefined && explicit !== null) return explicit
    if (answer.activeOrganizationId !== null) {
        return answer.activeOrganizationId
    }
    return answer.data[0]?.id ?? null
}

export function toOrganizationContext(
    answer: OrganizationListAnswer,
    platformRole: string | null | undefined,
    explicitActiveId?: string | null
): OrganizationContext {
    const organizations = answer.data.map((row) => toOrganization(row))
    const activeOrganizationId = activeOrganizationIdOf(
        answer,
        explicitActiveId
    )
    const active =
        organizations.find(
            (organization) => organization.id === activeOrganizationId
        ) ?? null

    return {
        activeOrganizationId,
        organizations,
        capabilities: organizationCapabilitiesOf(
            active?.role ?? null,
            platformRole
        ),
    }
}

// ── Members ─────────────────────────────────────────────────────────────────

/** One membership as identity lists it; the person may be nested or flattened. */
export interface OrganizationMemberRow {
    userId: string
    name?: string | null
    email?: string | null
    role?: string | null
    joinedAt?: DateLike | null
    user?: {
        name?: string | null
        email?: string | null
    } | null
}

export function toMember(
    row: OrganizationMemberRow,
    viewerId: string
): OrganizationMember {
    return {
        userId: row.userId,
        name: row.name ?? row.user?.name ?? row.userId,
        email: row.email ?? row.user?.email ?? '',
        role: organizationRoleOf(row.role),
        roleLabel: organizationRoleLabelOf(row.role),
        isYou: row.userId === viewerId,
        joinedAt: isoOrNull(row.joinedAt),
    }
}

// ── Invitations ─────────────────────────────────────────────────────────────

/** One invitation as identity lists it (the fields this module reads). */
export interface OrganizationInvitationRow {
    id: string
    email: string
    role: string
    status: OrganizationInvitationStatus
    createdAt: DateLike
    expiresAt: DateLike
    /** The inviter's account email; null when that account no longer exists. */
    invitedByEmail?: string | null
}

export function toInvitation(
    row: OrganizationInvitationRow
): OrganizationInvitation {
    return {
        id: row.id,
        email: row.email,
        role: organizationRoleOf(row.role),
        roleLabel: organizationRoleLabelOf(row.role),
        status: row.status,
        createdAt: iso(row.createdAt),
        expiresAt: iso(row.expiresAt),
        invitedBy: row.invitedByEmail ?? null,
    }
}

/** What the public accept page reads; it never carries the token or a member row. */
export interface OrganizationInvitationPreviewRow {
    organizationName: string
    organizationSlug: string
    email: string
    role: string
    /** Identity's own word for where the invitation stands. */
    status: OrganizationInvitationStatus
    expiresAt: DateLike
}

export function toInvitationPreview(
    row: OrganizationInvitationPreviewRow
): OrganizationInvitationPreview {
    return {
        organizationName: row.organizationName,
        organizationSlug: row.organizationSlug,
        email: row.email,
        role: organizationRoleOf(row.role),
        roleLabel: organizationRoleLabelOf(row.role),
        // The public preview does not name the inviter; null is the honest answer.
        invitedBy: null,
        expiresAt: iso(row.expiresAt),
        state: row.status,
    }
}

// ── Role bindings and effective access ──────────────────────────────────────

function bindingRoleOf(
    role: string | null | undefined
): OrganizationRoleBindingRole {
    const normalized = organizationRoleOf(role)
    return normalized === 'owner' ||
        normalized === 'admin' ||
        normalized === 'member' ||
        normalized === 'viewer'
        ? normalized
        : 'viewer'
}

function bindingSubjectTypeOf(
    value: string | null | undefined
): OrganizationRoleBindingSubjectType {
    return value === 'group' || value === 'service' ? value : 'user'
}

function bindingScopeTypeOf(
    value: string | null | undefined
): OrganizationRoleBindingScopeType {
    return value === 'project' || value === 'environment' || value === 'service'
        ? value
        : 'organization'
}

const BINDING_ROLE_RANK: Readonly<Record<OrganizationRoleBindingRole, number>> =
    {
        owner: 3,
        admin: 2,
        member: 1,
        viewer: 0,
    }

/** One role binding as identity returns it. */
export interface OrganizationRoleBindingRow {
    id: string
    organizationId: string
    subjectType?: string | null
    subjectId: string
    role?: string | null
    scopeType?: string | null
    scopeId?: string | null
    grantedBy?: string | null
    createdAt: DateLike
    updatedAt: DateLike
}

export function toRoleBinding(
    row: OrganizationRoleBindingRow
): OrganizationRoleBinding {
    const role = bindingRoleOf(row.role)
    return {
        id: row.id,
        organizationId: row.organizationId,
        subjectType: bindingSubjectTypeOf(row.subjectType),
        subjectId: row.subjectId,
        role,
        roleLabel: organizationRoleLabelOf(role),
        scopeType: bindingScopeTypeOf(row.scopeType),
        scopeId: row.scopeId ?? null,
        grantedBy: row.grantedBy ?? null,
        createdAt: iso(row.createdAt),
        updatedAt: iso(row.updatedAt),
    }
}

/** One contributing grant as identity's effective-access answer lists it. */
export interface OrganizationEffectiveAccessSourceRow {
    kind?: string | null
    bindingId?: string | null
    subjectType?: string | null
    subjectId?: string | null
    role?: string | null
    scopeType?: string | null
    scopeId?: string | null
}

export interface OrganizationEffectiveAccessRow {
    organizationId: string
    subjectId: string
    role?: string | null
    roleRank?: number | null
    scopeType?: string | null
    scopeId?: string | null
    permissions?: readonly string[] | null
    sources?: readonly OrganizationEffectiveAccessSourceRow[] | null
}

export function toEffectiveAccess(
    row: OrganizationEffectiveAccessRow
): OrganizationEffectiveAccess {
    const role = row.role == null ? null : bindingRoleOf(row.role)
    const roleRank =
        typeof row.roleRank === 'number'
            ? row.roleRank
            : role === null
              ? -1
              : BINDING_ROLE_RANK[role]
    return {
        organizationId: row.organizationId,
        subjectId: row.subjectId,
        role,
        roleLabel: role === null ? null : organizationRoleLabelOf(role),
        roleRank,
        scopeType: bindingScopeTypeOf(row.scopeType),
        scopeId: row.scopeId ?? null,
        permissions: [...(row.permissions ?? [])],
        sources: (row.sources ?? []).map((source) => {
            const normalizedRole = bindingRoleOf(source.role)
            return {
                kind: source.kind === 'membership' ? 'membership' : 'binding',
                bindingId: source.bindingId ?? null,
                subjectType:
                    source.subjectType == null
                        ? null
                        : bindingSubjectTypeOf(source.subjectType),
                subjectId: source.subjectId ?? null,
                role: normalizedRole,
                roleLabel: organizationRoleLabelOf(normalizedRole),
                scopeType: bindingScopeTypeOf(source.scopeType),
                scopeId: source.scopeId ?? null,
            }
        }),
    }
}
