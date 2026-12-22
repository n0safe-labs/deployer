import {
    PERMISSIONS,
    ROLE_SCOPES,
    capabilitiesOfRole,
    isPermission,
    isPermissionAllowedAtScope,
    isPlatformAdministrator,
    isSystemOnly,
    type RoleScope,
} from '@deployer/auth/authz'
import type {
    AccessApiKey,
    AccessAuditEntry,
    AccessDecision,
    AccessEffectiveDecision,
    AccessEffectiveExplain,
    AccessInvitation,
    AccessPermissionGroup,
    AccessRoleAssignment,
    AccessRoleBase,
    AccessRoleCapabilityDiff,
    AccessRoleGrantExplanation,
    AccessRoleOption,
    AccessRoleTemplate,
    AccessRoleViolation,
    AccessSession,
    AccessSimulation,
    AccessUnattributedAccess,
    AccessUserRow,
    AccessViewer,
} from '@deployer/bff-contracts'
import type { UserListInput } from '@deployer/identity-contracts/modules/user/list'

/**
 * The pure half of the Access module: shaping what the identity service answers into what the
 * screens render. No Effect, no Nest, so every rule here has a spec that needs no runtime.
 */

/** A date as it arrives from the client: a `Date`, or the ISO string it crossed the wire as. */
export type DateLike = Date | string

export function toIso(value: DateLike): string {
    return new Date(value).toISOString()
}

export function toIsoOrNull(value: DateLike | null | undefined): string | null {
    return value === null || value === undefined ? null : toIso(value)
}

// ── Roles ────────────────────────────────────────────────────────────────────

/** What the role catalogue says about one role (the fields this module reads). */
export interface CatalogueRole {
    id: string
    name: string
    label: string
    description: string | null
    scope: string
    resourceId?: string | null
    rank: number
    isSystem: boolean
    permissions: readonly string[]
    /** The template the role was created from; absent on a catalogue read that predates it. */
    template?: string | null
    assignedCount?: number
}

/** Platform/global roles, strongest first: the order of the matrix and the pickers. */
export function platformRoles(
    roles: readonly CatalogueRole[]
): CatalogueRole[] {
    return roles
        .filter((role) => role.scope === 'platform' || role.scope === 'global')
        .sort((a, b) => b.rank - a.rank)
}

/**
 * A stored scope in the screen's vocabulary. The catalogue names the platform level `platform`
 * and the screen calls it `global`; every resource scope, group included, keeps its own name. An
 * unknown value falls back to `global`, the level a caller of the old shape assumed.
 */
function roleScopeOf(value: string): AccessRoleBase['scope'] {
    return value === 'platform'
        ? 'global'
        : value === 'project' ||
            value === 'group' ||
            value === 'environment' ||
            value === 'node'
          ? value
          : 'global'
}

export function toRoleBase(role: CatalogueRole): AccessRoleBase {
    return {
        id: role.id,
        name: role.name,
        label: role.label,
        description: role.description,
        rank: role.rank,
        scope: roleScopeOf(role.scope),
        resourceId: role.resourceId ?? null,
        isSystem: role.isSystem,
        permissions: [...role.permissions],
        template: role.template ?? null,
        assignedCount: role.assignedCount ?? 0,
    }
}

/**
 * A role the caller may assign: platform-scoped and strictly below the caller's own rank.
 *
 * Rank is read from the catalogue, not compared by name. The server refuses a grant at or above
 * the actor's rank, so offering one would be a control that cannot work. An unreadable viewer
 * rank grants nothing: fail closed.
 */
export function isGrantable(
    role: Pick<CatalogueRole, 'scope' | 'rank' | 'permissions'>,
    viewerRank: number | null,
    viewerCapabilities: readonly string[] = []
): boolean {
    if (viewerRank === null || role.rank >= viewerRank) return false
    const platformLevel = role.scope === 'platform' || role.scope === 'global'
    // A scoped role is offered only when the caller's own set was read: the server also needs
    // project manage access, which this screen cannot infer from the rank.
    if (!platformLevel && viewerCapabilities.length === 0) return false
    const held = new Set(viewerCapabilities)
    return (
        viewerCapabilities.length === 0 ||
        role.permissions.every((permission) => held.has(permission))
    )
}

export function toRoleOption(role: CatalogueRole): AccessRoleOption {
    return { name: role.name, label: role.label, rank: role.rank }
}

/** One assignment row, with the labels and grant terms the assignment table shows. */
export function toAssignmentRow(
    row: {
        id: string
        subjectType: 'user' | 'organization'
        subjectId: string
        roleId: string
        roleName: string
        roleLabel: string
        roleScope: string
        resourceId: string | null
        scope: string
        scopeId: string | null
        effect: 'allow' | 'deny'
        /** Optional only so an older caller/fixture without the grant terms still maps. */
        expiresAt?: DateLike | null | undefined
        notBefore?: DateLike | null | undefined
        condition?:
            | {
                  kind:
                      | 'owner'
                      | 'environment'
                      | 'time'
                      | 'ip'
                      | 'cidr'
                      | 'ip-range'
                      | 'weekday'
                  params: Record<string, unknown>
                  summary: string
              }
            | null
            | undefined
        reason?: string | null | undefined
        createdAt: DateLike
    },
    subjectLabel: string | null = null,
    scopeLabel: string | null = null
): AccessRoleAssignment {
    const condition = row.condition
    return {
        id: row.id,
        subjectType: row.subjectType,
        subjectId: row.subjectId,
        subjectLabel,
        roleId: row.roleId,
        roleName: row.roleName,
        roleLabel: row.roleLabel,
        roleScope: roleScopeOf(row.roleScope),
        resourceId: row.resourceId,
        scope: roleScopeOf(row.scope),
        scopeId: row.scopeId,
        scopeLabel,
        effect: row.effect,
        expiresAt: toIsoOrNull(row.expiresAt),
        notBefore: toIsoOrNull(row.notBefore),
        condition:
            condition === null || condition === undefined
                ? null
                : {
                      kind: condition.kind,
                      params: { ...condition.params },
                      summary: condition.summary,
                  },
        reason: row.reason ?? null,
        createdAt: toIso(row.createdAt),
    }
}

/** Label when the catalogue knows the slug, the slug itself otherwise. */
export function roleLabelOf(
    roles: readonly CatalogueRole[],
    slug: string | null | undefined
): string | null {
    if (slug === null || slug === undefined || slug === '') return null
    return roles.find((role) => role.name === slug)?.label ?? slug
}

/**
 * Who is looking and what they hold.
 *
 * The permission set is the catalogue row the caller's role names (so a custom role resolves),
 * and the built-in declaration when the catalogue could not be read (`roles` is `null`).
 * Strings the catalog does not define are dropped.
 */
export function viewerOf(
    userId: string,
    role: string | null,
    roles: readonly CatalogueRole[] | null
): AccessViewer {
    const row =
        role === null || roles === null
            ? undefined
            : roles.find((entry) => entry.name === role)
    const fromCatalogue = row?.permissions.filter(isPermission)
    const capabilities =
        fromCatalogue ?? (role === null ? [] : [...capabilitiesOfRole(role)])
    return {
        userId,
        role,
        rank: row?.rank ?? null,
        administrator: isPlatformAdministrator(role),
        capabilities: [...capabilities],
    }
}

// ── The permission catalogue ─────────────────────────────────────────────────

/** A few resource slugs read badly when title-cased. */
const RESOURCE_LABELS: Readonly<Record<string, string>> = {
    'dns.provider': 'DNS providers',
    'dns.record': 'DNS records',
    'env.var': 'Environment variables',
    'platform.secret': 'Platform secrets',
}

function humanize(token: string): string {
    const spaced = token.replace(/[._:-]/g, ' ')
    return spaced.charAt(0).toUpperCase() + spaced.slice(1)
}

function resourceLabel(resource: string): string {
    return RESOURCE_LABELS[resource] ?? humanize(resource)
}

/**
 * Every permission the platform declares, grouped by resource in declaration order.
 *
 * `held` is the caller's own set: the server refuses a permission its actor does not hold, and a
 * system-only permission can never go on a custom role, so neither is offered as grantable.
 */
export function buildCatalog(
    held: ReadonlySet<string>
): AccessPermissionGroup[] {
    const groups = new Map<string, AccessPermissionGroup>()
    for (const key of Object.keys(PERMISSIONS).filter(isPermission)) {
        const definition = PERMISSIONS[key]
        const separator = key.indexOf(':')
        const resource = separator < 0 ? key : key.slice(0, separator)
        const action = separator < 0 ? '' : key.slice(separator + 1)
        const group = groups.get(resource) ?? {
            resource,
            label: resourceLabel(resource),
            permissions: [],
        }
        group.permissions.push({
            key,
            resource,
            action,
            label: `${resourceLabel(resource)}: ${humanize(action).toLowerCase()}`,
            description: definition.description,
            risk: definition.risk,
            scopes: ROLE_SCOPES.filter((scope: RoleScope) =>
                isPermissionAllowedAtScope(key, scope)
            ),
            grantable: !isSystemOnly(key) && held.has(key),
        })
        groups.set(resource, group)
    }
    return [...groups.values()]
}

// ── People ───────────────────────────────────────────────────────────────────

/** An account as the identity service lists it (the fields this module reads). */
export interface DirectoryUser {
    id: string
    name: string
    email: string
    emailVerified: boolean
    role?: string | undefined
    banned?: boolean | undefined
    createdAt: DateLike
}

/** The real security facts the identity service returns for one account. */
export interface DirectoryUserSecurity {
    userId: string
    twoFactorEnabled: boolean
    lastActiveAt: DateLike | null
}

/**
 * One account row.
 *
 * `security` is `null` when the batch read failed (or when the caller only loaded the account
 * itself), so the two security fields stay `null` and the screen names the missing source instead
 * of drawing "no MFA" beside a person nobody checked.
 */
export function toUserRow(
    user: DirectoryUser,
    roles: readonly CatalogueRole[],
    viewerId: string,
    security: DirectoryUserSecurity | null = null
): AccessUserRow {
    const roleRow =
        user.role === undefined
            ? undefined
            : roles.find((entry) => entry.name === user.role)
    return {
        id: user.id,
        name: user.name,
        email: user.email,
        emailVerified: user.emailVerified,
        role: user.role ?? null,
        roleLabel: roleLabelOf(roles, user.role),
        suspended: user.banned === true,
        createdAt: toIso(user.createdAt),
        twoFactorEnabled: security === null ? null : security.twoFactorEnabled,
        lastActiveAt:
            security === null ? null : toIsoOrNull(security.lastActiveAt),
        roleRank: roleRow?.rank ?? null,
        isYou: user.id === viewerId,
    }
}

/**
 * The identity filter for the people list.
 *
 * `q` searches name OR email through the contract's logical `_or`; `role` is an exact stored slug;
 * `suspended` means banned. No filter means the whole directory.
 */
export function userFilter(params: {
    q?: string | undefined
    role?: string | undefined
    status: 'all' | 'suspended'
}): UserListInput['filter'] {
    const filter: NonNullable<UserListInput['filter']> = {}
    const q = params.q?.trim() ?? ''
    if (params.role !== undefined && params.role !== '') {
        filter.role = { operator: 'eq', value: params.role }
    }
    if (params.status === 'suspended') {
        filter.banned = { operator: 'eq', value: true }
    }
    if (q !== '') {
        // The email filter is typed as an email by the identity contract: sending `admin` to it is a
        // 400, not an empty result. Only search the email column when the text could be one.
        const looksLikeEmail = /^[^\s@]+@[^\s@]+$/.test(q)
        filter._or = [
            { name: { operator: 'ilike', value: q } },
            ...(looksLikeEmail
                ? [{ email: { operator: 'ilike' as const, value: q } }]
                : []),
        ]
    }
    return Object.keys(filter).length === 0 ? undefined : filter
}

/** One session of a person, as the identity service lists it. */
export interface DirectorySession {
    id: string
    createdAt: DateLike
    expiresAt: DateLike
    ipAddress: string | null
    userAgent: string | null
    impersonatedBy: string | null
}

export function toSessionRow(
    session: DirectorySession,
    currentSessionId: string | null
): AccessSession {
    return {
        id: session.id,
        device: session.userAgent,
        ipAddress: session.ipAddress,
        createdAt: toIso(session.createdAt),
        expiresAt: toIso(session.expiresAt),
        impersonated: session.impersonatedBy !== null,
        isCurrent: currentSessionId !== null && session.id === currentSessionId,
    }
}

// ── Invitations and API keys ─────────────────────────────────────────────────

export interface LedgerInvitation {
    id: string
    email: string
    role: string
    status: AccessInvitation['status']
    createdAt: DateLike
    expiresAt: DateLike
    usedAt: DateLike | null
    revokedAt: DateLike | null
    invitedBy?: string | null
    emailDelivered?: boolean | null
}

export function toInvitationRow(
    invitation: LedgerInvitation,
    roles: readonly CatalogueRole[]
): AccessInvitation {
    return {
        id: invitation.id,
        email: invitation.email,
        role: invitation.role,
        roleLabel: roleLabelOf(roles, invitation.role) ?? invitation.role,
        status: invitation.status,
        createdAt: toIso(invitation.createdAt),
        expiresAt: toIso(invitation.expiresAt),
        usedAt: toIsoOrNull(invitation.usedAt),
        revokedAt: toIsoOrNull(invitation.revokedAt),
        invitedBy: invitation.invitedBy ?? null,
        emailDelivered: invitation.emailDelivered ?? null,
    }
}

export interface LedgerApiKey {
    id: string
    name: string
    start: string | null
    role: string
    permissions: readonly string[]
    /** Optional only so an identity build that predates the field still maps: absence means unrestricted. */
    ipAllowlist?: readonly string[] | undefined
    scope:
        | { readonly type: 'platform' }
        | { readonly type: 'project'; readonly projectId: string }
        | {
              readonly type: 'environment'
              readonly projectId: string
              readonly environmentId: string
          }
    rotatedFromId: string | null
    rotatedToId: string | null
    rotationEndsAt: DateLike | null
    expiresAt: DateLike | null
    createdAt: DateLike
    lastUsedAt: DateLike | null
    enabled: boolean
    revokedAt: DateLike | null
}

/** Disabled wins over expired: a key that was turned off is not "waiting to expire". */
export function apiKeyState(
    key: Pick<LedgerApiKey, 'enabled' | 'expiresAt'>,
    now: number
): AccessApiKey['state'] {
    if (!key.enabled) return 'disabled'
    if (key.expiresAt !== null && new Date(key.expiresAt).getTime() <= now) {
        return 'expired'
    }
    return 'active'
}

/** Names a scope read could resolve; absent means the screen has only the id. */
export interface ApiKeyScopeNames {
    projects?: ReadonlyMap<string, string>
    environments?: ReadonlyMap<string, string>
}

export function toApiKeyRow(
    key: LedgerApiKey,
    roles: readonly CatalogueRole[],
    now: number,
    names: ApiKeyScopeNames = {}
): AccessApiKey {
    const projectId = key.scope.type === 'platform' ? null : key.scope.projectId
    const environmentId =
        key.scope.type === 'environment' ? key.scope.environmentId : null
    return {
        id: key.id,
        name: key.name,
        prefix: key.start,
        role: key.role,
        roleLabel: roleLabelOf(roles, key.role) ?? key.role,
        permissions: [...key.permissions],
        ipAllowlist: [...(key.ipAllowlist ?? [])],
        scope: {
            type: key.scope.type,
            projectId,
            environmentId,
            projectName:
                projectId === null
                    ? null
                    : (names.projects?.get(projectId) ?? null),
            environmentName:
                environmentId === null
                    ? null
                    : (names.environments?.get(environmentId) ?? null),
        },
        rotatedFromId: key.rotatedFromId,
        rotatedToId: key.rotatedToId,
        rotationEndsAt: toIsoOrNull(key.rotationEndsAt),
        state: apiKeyState(key, now),
        expiresAt: toIsoOrNull(key.expiresAt),
        createdAt: toIso(key.createdAt),
        lastUsedAt: toIsoOrNull(key.lastUsedAt),
        revokedAt: toIsoOrNull(key.revokedAt),
    }
}

// ── The audit log ────────────────────────────────────────────────────────────

/**
 * A sentence per audit row. The service records `action` as a machine name; an operator scanning
 * the log needs "changed the role of …". An unknown action falls back to the raw name rather
 * than a guessed verb: a wrong sentence is worse than an ugly one.
 */
const VERBS: Readonly<Record<string, string>> = {
    'sign-in': 'signed in',
    'sign-out': 'signed out',
    'user-created': 'created user',
    'user-updated': 'updated user',
    'user-deleted': 'deleted user',
    'email-change': 'changed the email of',
    'role-change': 'changed the role of',
    'access-denied': 'was refused access as',
    'role-created': 'created role',
    'role-updated': 'changed role',
    'role-deleted': 'deleted role',
    'role-assigned': 'assigned role',
    'role-unassigned': 'unassigned role',
    ban: 'suspended',
    unban: 'reinstated',
    'password-changed': 'changed the password of',
    'session-revoked': 'revoked a session of',
    'api-key-created': 'created an API key for',
    'api-key-renamed': 'renamed the API key',
    'api-key-rotated': 'rotated the API key',
    'api-key-revoked': 'revoked an API key of',
    'two-factor-enabled': 'enabled two-factor for',
    'passkey-added': 'added a passkey to',
    'invite-created': 'invited',
    'invite-revoked': 'revoked an invitation for',
    'invite-accepted': 'accepted the invitation for',
    'device-approved': 'approved a device for',
    'impersonation-start': 'started impersonating',
    'impersonation-stop': 'stopped impersonating',
    'impersonation-writes-enabled': 'let an impersonation write as',
    'approval-requested': 'asked for approval of',
    'approval-decided': 'decided an approval for',
    'approval-consumed': 'used an approval for',
}

/** Short enough for a table cell; the full id stays in the row. */
export function shortAuditId(id: string): string {
    return id.length > 12 ? `${id.slice(0, 8)}…` : id
}

/** Named components that act without a person (`Actor.system(source)`). */
const SYSTEM_ACTOR_IDS = new Set([
    'fleet-secrets',
    'github-push',
    'mesh',
    'mesh-peer',
    'schedule',
    'scheduler',
    'system',
    'systeminformation',
])

const NODE_MEMBER_ID = /^(node|member)-/i
const UUID =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

function text(value: unknown): string | null {
    return typeof value === 'string' && value.trim() !== '' ? value : null
}

export type AuditActorKind = AccessAuditEntry['actor']['kind']

/**
 * Who an audit row names. The service only records `actorId`, so the kind comes from the
 * conventions the platform already uses (user ids are UUIDs, system actors are named sources,
 * node agents are `node-<id>`), plus explicit facts in `detail` when a producer records them.
 */
export function classifyActor(row: {
    actorId: string | null
    detail: Record<string, unknown>
}): { kind: AuditActorKind; id: string | null; label: string } {
    const id = text(row.actorId)
    if (id === null) {
        return { kind: 'none', id: null, label: 'An unauthenticated caller' }
    }
    const explicit = text(row.detail.actorKind) ?? text(row.detail.actorType)
    const short = shortAuditId(id)
    const kind: AuditActorKind =
        explicit === 'mesh-member' ||
        explicit === 'system' ||
        explicit === 'user'
            ? explicit
            : text(row.detail.nodeId) !== null ||
                text(row.detail.memberId) !== null ||
                NODE_MEMBER_ID.test(id)
              ? 'mesh-member'
              : SYSTEM_ACTOR_IDS.has(id)
                ? 'system'
                : UUID.test(id)
                  ? 'user'
                  : 'system'
    const label =
        kind === 'user'
            ? `User ${short}`
            : kind === 'mesh-member'
              ? `Mesh member ${short}`
              : id
    return { kind, id, label }
}

/** A key that may hold a credential is never shown, even if a producer wrote one by mistake. */
const SENSITIVE =
    /(secret|password|passwd|token|api[-_]?key|private[-_]?key|credential|cookie|authorization|signature)/i
const MAX_VALUE_LENGTH = 200

function renderValue(value: unknown): string {
    if (value === null || value === undefined) return 'null'
    if (typeof value === 'string') {
        return value.length > MAX_VALUE_LENGTH
            ? `${value.slice(0, MAX_VALUE_LENGTH)}…`
            : value
    }
    if (
        typeof value === 'number' ||
        typeof value === 'boolean' ||
        typeof value === 'bigint'
    ) {
        return String(value)
    }
    if (Array.isArray(value)) {
        return (value as unknown[]).map(renderValue).join(', ')
    }
    return Object.keys(value).length === 0 ? '{}' : '{…}'
}

/** One level of keys is what producers write; a nested object is summarised, never dumped. */
export function redactDetail(
    detail: Record<string, unknown>
): AccessAuditEntry['detail'] {
    return Object.entries(detail).map(([key, value]) =>
        SENSITIVE.test(key)
            ? { key, value: null, redacted: true }
            : { key, value: renderValue(value), redacted: false }
    )
}

export interface LedgerAuditRow {
    id: number
    action: string
    actorId: string | null
    targetId: string | null
    result: 'success' | 'refused'
    ip: string | null
    userAgent: string | null
    detail: Record<string, unknown>
    correlationId?: string | null | undefined
    requestId?: string | null | undefined
    traceparent?: string | null | undefined
    createdAt: DateLike
}

export function toAuditEntry(row: LedgerAuditRow): AccessAuditEntry {
    const actor = classifyActor(row)
    const verb = VERBS[row.action] ?? `did ${row.action} on`
    const sentence =
        row.targetId === null
            ? `${actor.label} ${verb}`
            : `${actor.label} ${verb} ${shortAuditId(row.targetId)}`
    return {
        id: row.id,
        action: row.action,
        sentence,
        actor,
        targetId: row.targetId,
        result: row.result,
        ip: row.ip,
        userAgent: row.userAgent,
        detail: redactDetail(row.detail),
        correlationId: row.correlationId ?? null,
        requestId: row.requestId ?? null,
        traceparent: row.traceparent ?? null,
        createdAt: toIso(row.createdAt),
    }
}

// ── Role templates, explain, simulation and decisions ────────────────────────
//
// Identity owns the rule and answers with its own shape; these projections only rename fields,
// normalise the scope vocabulary and turn its dates into ISO strings. Nothing is recomputed: a
// second implementation here is exactly how a preview drifts from the gate.

/** A template as identity reports it (the fields this module reads). */
export interface IdentityRoleTemplate {
    id: string | null
    slug: string
    name: string
    label: string
    description: string | null
    scope: string
    baseRole: string | null
    rank: number
    permissions: readonly string[]
    system: boolean
    source: 'system' | 'database'
}

export function toRoleTemplate(
    template: IdentityRoleTemplate
): AccessRoleTemplate {
    return {
        id: template.id,
        slug: template.slug,
        name: template.name,
        label: template.label,
        description: template.description,
        scope: roleScopeOf(template.scope),
        baseRole: template.baseRole,
        rank: template.rank,
        permissions: [...template.permissions],
        system: template.system,
        source: template.source,
    }
}

export interface IdentityRoleCapabilityDiff {
    templateSlug: string
    roleId: string | null
    current: readonly string[]
    proposed: readonly string[]
    added: readonly string[]
    removed: readonly string[]
    retained: readonly string[]
    refused: readonly { permission: string; reason: string }[]
}

export function toRoleCapabilityDiff(
    diff: IdentityRoleCapabilityDiff
): AccessRoleCapabilityDiff {
    return {
        templateSlug: diff.templateSlug,
        roleId: diff.roleId,
        current: [...diff.current],
        proposed: [...diff.proposed],
        added: [...diff.added],
        removed: [...diff.removed],
        retained: [...diff.retained],
        refused: diff.refused.map((entry) => ({
            permission: entry.permission,
            reason: entry.reason,
        })),
    }
}

export interface IdentityRoleGrant {
    id: string
    source: 'built-in' | 'role' | 'direct' | 'group'
    role: string | null
    permissions: readonly string[]
    scope: string
    scopeId: string | null
    effect: 'allow' | 'deny'
    expiresAt: DateLike | null
    notBefore: DateLike | null
    condition: {
        kind:
            | 'owner'
            | 'environment'
            | 'time'
            | 'ip'
            | 'cidr'
            | 'ip-range'
            | 'weekday'
            | 'unknown'
        summary: string
    } | null
    inherited: boolean
}

export function toGrantExplanation(
    grant: IdentityRoleGrant
): AccessRoleGrantExplanation {
    return {
        id: grant.id,
        source: grant.source,
        role: grant.role,
        permissions: [...grant.permissions],
        scope: roleScopeOf(grant.scope),
        scopeId: grant.scopeId,
        effect: grant.effect,
        expiresAt: toIsoOrNull(grant.expiresAt),
        notBefore: toIsoOrNull(grant.notBefore),
        condition:
            grant.condition === null
                ? null
                : {
                      kind: grant.condition.kind,
                      summary: grant.condition.summary,
                  },
        inherited: grant.inherited,
    }
}

export interface IdentityRoleViolation {
    code:
        | 'client_ip_unavailable'
        | 'node_selector_unresolved'
        | 'condition_not_met'
        | 'unknown_condition'
        | 'missing_request_fact'
    permission: string | null
    grantId: string | null
    dependency: string | null
    detail: string
}

export function toRoleViolation(
    violation: IdentityRoleViolation
): AccessRoleViolation {
    return {
        code: violation.code,
        permission: violation.permission,
        grantId: violation.grantId,
        dependency: violation.dependency,
        detail: violation.detail,
    }
}

export interface IdentityEffectiveDecision {
    permission: string
    allowed: boolean
    reason: string
    grantId: string | null
    expiresAt: DateLike | null
    conditions: readonly string[]
    /** Optional only so an identity build that predates the field still maps as no refusal. */
    conditionRefusal?:
        | 'missing-request-fact'
        | 'client_ip_unavailable'
        | 'unknown-condition'
        | 'condition-not-met'
        | null
        | undefined
    /** Optional only so an identity build that predates the field still maps as no violations. */
    violations?: readonly IdentityRoleViolation[] | undefined
}

export function toEffectiveDecision(
    decision: IdentityEffectiveDecision
): AccessEffectiveDecision {
    return {
        permission: decision.permission,
        allowed: decision.allowed,
        reason: decision.reason,
        grantId: decision.grantId,
        expiresAt: toIsoOrNull(decision.expiresAt),
        conditions: [...decision.conditions],
        conditionRefusal: decision.conditionRefusal ?? null,
        violations: (decision.violations ?? []).map(toRoleViolation),
    }
}

/** Access identity found but could not pin on one grant, as its explain output reports it. */
export interface IdentityUnattributedAccess {
    source: AccessUnattributedAccess['source']
    detail: string
    permissions: readonly string[]
}

export function toUnattributedAccess(
    entry: IdentityUnattributedAccess
): AccessUnattributedAccess {
    return {
        source: entry.source,
        detail: entry.detail,
        permissions: [...entry.permissions],
    }
}

export interface IdentityEffectiveExplain {
    subjectId: string
    scope: string
    scopeId: string | null
    permission: string | null
    allowed: boolean | null
    builtIn: readonly string[]
    custom: readonly string[]
    permissions: readonly string[]
    denied: readonly string[]
    sources: readonly string[]
    grants: readonly IdentityRoleGrant[]
    decisions: readonly IdentityEffectiveDecision[]
    /**
     * Optional only so an identity build that predates the field still maps: its absence means
     * "not reported", carried as an empty list rather than invented entries.
     */
    unattributed?: readonly IdentityUnattributedAccess[] | undefined
    /** Optional only so an identity build that predates the field still maps as no violations. */
    violations?: readonly IdentityRoleViolation[] | undefined
}

export function toRoleEffectiveExplain(
    explain: IdentityEffectiveExplain
): AccessEffectiveExplain {
    return {
        subjectId: explain.subjectId,
        scope: roleScopeOf(explain.scope),
        scopeId: explain.scopeId,
        permission: explain.permission,
        allowed: explain.allowed,
        builtIn: [...explain.builtIn],
        custom: [...explain.custom],
        permissions: [...explain.permissions],
        denied: [...explain.denied],
        sources: [...explain.sources],
        grants: explain.grants.map(toGrantExplanation),
        decisions: explain.decisions.map(toEffectiveDecision),
        unattributed: (explain.unattributed ?? []).map(toUnattributedAccess),
        violations: (explain.violations ?? []).map(toRoleViolation),
    }
}

export interface IdentityRoleSimulation {
    subjectId: string
    scope: string
    scopeId: string | null
    applied: false
    before: readonly string[]
    after: readonly string[]
    added: readonly string[]
    removed: readonly string[]
    denied: readonly string[]
    decisions: readonly IdentityEffectiveDecision[]
    /**
     * Optional only so an identity build that predates the field still maps: its absence means
     * "not reported", carried as an empty list rather than invented entries.
     */
    unattributed?: readonly IdentityUnattributedAccess[] | undefined
    /** Optional only so an identity build that predates the field still maps as no violations. */
    violations?: readonly IdentityRoleViolation[] | undefined
}

export function toRoleSimulation(
    simulation: IdentityRoleSimulation
): AccessSimulation {
    return {
        subjectId: simulation.subjectId,
        scope: roleScopeOf(simulation.scope),
        scopeId: simulation.scopeId,
        applied: false,
        before: [...simulation.before],
        after: [...simulation.after],
        added: [...simulation.added],
        removed: [...simulation.removed],
        denied: [...simulation.denied],
        decisions: simulation.decisions.map(toEffectiveDecision),
        unattributed: (simulation.unattributed ?? []).map(toUnattributedAccess),
        violations: (simulation.violations ?? []).map(toRoleViolation),
    }
}

export interface IdentityRoleDecision {
    id: number
    at: DateLike
    actorId: string
    actorRole: string | null
    actorKind: string
    permission: string
    resource: string
    action: string
    /** Identity stores the scope kind as free text; the screen uses the role vocabulary. */
    scopeKind: string
    scopeId: string | null
    decision: 'allow' | 'deny'
    mode: 'shadow' | 'enforce'
    enforced: boolean
    wouldStatus: number
    reason: string
    undeclared: boolean
    correlationId: string | null
}

export function toRoleDecision(row: IdentityRoleDecision): AccessDecision {
    return {
        id: row.id,
        at: toIso(row.at),
        actorId: row.actorId,
        actorRole: row.actorRole,
        actorKind: row.actorKind,
        permission: row.permission,
        resource: row.resource,
        action: row.action,
        scope: roleScopeOf(row.scopeKind),
        scopeId: row.scopeId,
        decision: row.decision,
        mode: row.mode,
        enforced: row.enforced,
        wouldStatus: row.wouldStatus,
        reason: row.reason,
        undeclared: row.undeclared,
        correlationId: row.correlationId,
    }
}
