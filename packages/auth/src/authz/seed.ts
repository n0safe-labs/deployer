import { systemRoleSeedRows, type SystemRoleSeedRow } from './custom-roles'
import { SYSTEM_ROLES } from './definition'

/**
 * The one-shot data migration (`SEC-052`): legacy roles, collaborators and project ownership become grants.
 *
 * Pure by construction — it takes the legacy rows as values and returns the rows to insert plus a report. The caller runs
 * it in dry-run first (`renderSeedReport`) and only then writes, inside one transaction. Nothing here reads a database,
 * so the report can be produced on a production copy without a connection.
 */

/** The legacy rows this generator understands; nothing else is needed from the source tables. */
export interface SeedInput {
    readonly users: readonly {
        readonly id: string
        /** `user.role` today: a platform role name. */
        readonly role: string
        readonly disabled?: boolean
    }[]
    readonly projects: readonly {
        readonly id: string
        readonly ownerId: string | null
    }[]
    readonly collaborators: readonly {
        readonly projectId: string
        readonly userId: string
        readonly role: string
    }[]
}

export type SeedRole = SystemRoleSeedRow

/** One `authz_grants` row. `roleName` is resolved to `roleId` by the writer. */
export interface SeedGrant {
    /** Deterministic, unique: what makes a second run a no-op instead of a duplicate grant. */
    readonly dedupeKey: string
    readonly subjectType: 'user'
    readonly subjectId: string
    readonly roleName: string
    readonly effect: 'allow'
    readonly scopeType: 'platform' | 'project'
    readonly scopeId: string | null
    readonly source: 'migration' | 'ownership'
}

/** What a dry run prints. `ok: false` means at least one blocker; the real run must not proceed. */
export interface SeedReport {
    readonly ok: boolean
    readonly dryRun: true
    readonly countsByRole: Readonly<Record<string, number>>
    readonly countsBySource: Readonly<Record<SeedGrant['source'], number>>
    /** Active accounts that end up with no grant at all — the people the migration would lock out. */
    readonly usersWithoutGrant: readonly string[]
    /** Projects whose owner is absent, disabled or unknown. */
    readonly projectsWithoutOwner: readonly string[]
    /** Legacy rows that could not be mapped, with the reason. */
    readonly dropped: readonly {
        readonly ref: string
        readonly reason: string
    }[]
    readonly totalGrants: number
    readonly roleCount: number
    readonly blockers: readonly string[]
}

export interface SeedResult {
    readonly roles: readonly SeedRole[]
    readonly grants: readonly SeedGrant[]
    readonly report: SeedReport
}

/** `user` is the baseline account with no capabilities; unknown names are refused rather than guessed. */
const PLATFORM_ROLES = new Set(
    Object.entries(SYSTEM_ROLES)
        .filter(([, role]) => role.scope === 'platform')
        .map(([name]) => name)
)

const PROJECT_ROLES = new Set(
    Object.entries(SYSTEM_ROLES)
        .filter(([, role]) => role.scope === 'project')
        .map(([name]) => name)
)

/** Legacy role names that must not survive as-is. `member` was never a platform role in this codebase. */
const LEGACY_PLATFORM_ROLE: Readonly<Record<string, string>> = {
    member: 'user',
}

const grantKey = (grant: Omit<SeedGrant, 'dedupeKey'>): string =>
    [
        grant.source,
        grant.scopeType,
        grant.scopeId ?? 'platform',
        grant.subjectType,
        grant.subjectId,
        'role',
        grant.roleName,
    ].join(':')

/**
 * Turn the legacy rows into `authz_roles` + `authz_grants` rows and a report.
 *
 * Idempotent: the dedupe key is derived from the grant's identity, so the writer's `on conflict (dedupe_key) do nothing`
 * turns a second run into zero rows.
 */
export function generateAuthzSeed(input: SeedInput): SeedResult {
    const roles = systemRoleSeedRows()
    const grants: SeedGrant[] = []
    const dropped: { ref: string; reason: string }[] = []
    const activeUsers = new Map(
        input.users
            .filter((user) => user.disabled !== true)
            .map((user) => [user.id, user])
    )

    for (const user of input.users) {
        const role = LEGACY_PLATFORM_ROLE[user.role] ?? user.role
        if (!PLATFORM_ROLES.has(role)) {
            dropped.push({
                ref: `user:${user.id}`,
                reason: `unknown platform role "${user.role}"`,
            })
            continue
        }
        if (user.disabled === true) continue
        const grant: Omit<SeedGrant, 'dedupeKey'> = {
            subjectType: 'user',
            subjectId: user.id,
            roleName: role,
            effect: 'allow',
            scopeType: 'platform',
            scopeId: null,
            source: 'migration',
        }
        grants.push({ ...grant, dedupeKey: grantKey(grant) })
    }

    const projectsWithoutOwner: string[] = []
    for (const project of input.projects) {
        if (project.ownerId === null || !activeUsers.has(project.ownerId)) {
            projectsWithoutOwner.push(project.id)
            continue
        }
        const grant: Omit<SeedGrant, 'dedupeKey'> = {
            subjectType: 'user',
            subjectId: project.ownerId,
            roleName: 'owner',
            effect: 'allow',
            scopeType: 'project',
            scopeId: project.id,
            source: 'ownership',
        }
        grants.push({ ...grant, dedupeKey: grantKey(grant) })
    }

    for (const collaborator of input.collaborators) {
        if (!activeUsers.has(collaborator.userId)) {
            dropped.push({
                ref: `collaborator:${collaborator.projectId}:${collaborator.userId}`,
                reason: 'user is absent or disabled',
            })
            continue
        }
        if (!PROJECT_ROLES.has(collaborator.role)) {
            dropped.push({
                ref: `collaborator:${collaborator.projectId}:${collaborator.userId}`,
                reason: `unknown project role "${collaborator.role}"`,
            })
            continue
        }
        const grant: Omit<SeedGrant, 'dedupeKey'> = {
            subjectType: 'user',
            subjectId: collaborator.userId,
            roleName: collaborator.role,
            effect: 'allow',
            scopeType: 'project',
            scopeId: collaborator.projectId,
            source: 'migration',
        }
        grants.push({ ...grant, dedupeKey: grantKey(grant) })
    }

    const unique = new Map(grants.map((grant) => [grant.dedupeKey, grant]))
    const deduped = [...unique.values()]
    const granted = new Set(deduped.map((grant) => grant.subjectId))
    const usersWithoutGrant = [...activeUsers.keys()].filter(
        (id) => !granted.has(id)
    )

    const countsByRole: Record<string, number> = {}
    const countsBySource: Record<SeedGrant['source'], number> = {
        migration: 0,
        ownership: 0,
    }
    for (const grant of deduped) {
        countsByRole[grant.roleName] = (countsByRole[grant.roleName] ?? 0) + 1
        countsBySource[grant.source] += 1
    }

    const blockers: string[] = []
    const activeOwner = deduped.some(
        (grant) =>
            grant.scopeType === 'platform' &&
            grant.roleName === 'superAdmin' &&
            activeUsers.has(grant.subjectId)
    )
    if (!activeOwner)
        blockers.push(
            'no active account would hold platform.superAdmin: the migration would lock everyone out'
        )

    return {
        roles,
        grants: deduped,
        report: {
            ok: blockers.length === 0,
            dryRun: true,
            countsByRole,
            countsBySource,
            usersWithoutGrant,
            projectsWithoutOwner,
            dropped,
            totalGrants: deduped.length,
            roleCount: roles.length,
            blockers,
        },
    }
}

/** The dry-run report, as an operator reads it before approving the write. */
export function renderSeedReport(result: SeedResult): string {
    const { report } = result
    const lines = [
        `authz seed — DRY RUN (${report.ok ? 'ready' : 'BLOCKED'})`,
        `roles: ${String(report.roleCount)}, grants: ${String(report.totalGrants)}`,
        `by source: migration ${String(report.countsBySource.migration)}, ownership ${String(report.countsBySource.ownership)}`,
        'by role:',
        ...Object.entries(report.countsByRole)
            .sort(([left], [right]) => left.localeCompare(right))
            .map(([role, count]) => `  ${role}: ${String(count)}`),
    ]

    if (report.usersWithoutGrant.length > 0)
        lines.push(
            `active users with no grant (${String(report.usersWithoutGrant.length)}): ${report.usersWithoutGrant.join(', ')}`
        )
    if (report.projectsWithoutOwner.length > 0)
        lines.push(
            `projects without an owner grant (${String(report.projectsWithoutOwner.length)}): ${report.projectsWithoutOwner.join(', ')}`
        )
    for (const entry of report.dropped)
        lines.push(`dropped ${entry.ref}: ${entry.reason}`)
    for (const blocker of report.blockers) lines.push(`BLOCKER: ${blocker}`)

    return lines.join('\n')
}
