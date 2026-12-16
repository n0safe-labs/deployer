import { rankInRoles, SYSTEM_ROLES_TABLE } from '@deployer/auth/authz'
import {
    searchKinds,
    type SearchKind,
    type SearchRequestQuery,
    type SearchResponse,
    type SearchResultItem,
} from '@deployer/bff-contracts/modules/search'

import {
    groupIncidents,
    incidentIdOf,
    incidentTitleOf,
    parseResourceKey,
    type IncidentRowView,
} from '@/modules/inbox/incident-read-model/incident-read-model'

/**
 * Global-search model: the caller's visibility scope, the ranking ladder and
 * the pure row→result mapping. No I/O lives here, so every rule the search
 * promises (who sees what, how ties break, what a path is) is testable without
 * a database.
 *
 * ── WHERE EACH VISIBILITY RULE COMES FROM ───────────────────────────────────
 * Replicated, not imported, because the owning tiers check access inside their
 * own services and export no predicate a sibling tier can call:
 *
 * - project — tier/project `listProjects`: organization scope, plus (unless the
 *   caller ranks at platform admin) `ownerId = user OR a collaborator row`.
 * - service — tier/project `listServices`: the same organization scope narrowed
 *   to `findAccessibleProjectIds(user)` (owned or shared projects), admin excepted.
 * - release — tier/runtime deployment reads (`assertReadAccess`): a platform
 *   operator bypasses; otherwise the caller needs read access to the run's
 *   project (owner, or collaborator in `READ_PROJECT_ROLES`).
 * - database — tier/runtime database reads: a platform operator may list
 *   unscoped; otherwise project membership in the read roles
 *   (`owner/maintainer/deployer/member`) on the database's project.
 * - domain — tier/project `listProjectDomains` requires `domain:read` on the
 *   project; in the authz catalogue (`@deployer/auth/authz` definition) that
 *   permission is held by project roles owner, maintainer and member — the
 *   deployer bundle grants deploys, not domains. No platform bypass is
 *   replicated: the domain surface declares none.
 * - incident — BFF inbox incident reads are the operations roles only
 *   (`superAdmin`/`admin`/`operator`, incident.controller) over platform-wide
 *   rows that carry no tenant or project column. Search replays exactly that
 *   audience and returns nothing to anyone else.
 * - schedule — a schedule belongs to a service; visibility follows the service
 *   rule (tenant + accessible project unless platform admin).
 * - preview — a pull-request preview belongs to a project (and service);
 *   visibility follows the project read roles unless a platform operator.
 * - runbook — runbooks are platform-operator-only in the BFF (`requirePlatformRole`
 *   on the inbox/runbooks controller) and carry `organization_id`; search shows
 *   them only to platform operators, tenant-scoped, and never project-filters
 *   an unreadable project.
 * - template — the deployment-template catalogue is global (`is_system` rows)
 *   and carries no tenant or project column; any authenticated caller may read
 *   it, so search shows the catalogue to every signed-in caller.
 *
 * Every replicated rule errs toward showing LESS than the owning screen when
 * the sources disagree (a group grant without a collaborator row, say): search
 * may under-include, it must never leak.
 */

/** The platform roles the incident ledger answers to (inbox incident controller). */
export const PLATFORM_OPERATOR_ROLES = [
    'superAdmin',
    'admin',
    'operator',
] as const

/** Collaborator roles that may read a project's deployments and databases (tier/runtime). */
export const READ_PROJECT_ROLES = [
    'owner',
    'maintainer',
    'deployer',
    'member',
] as const

/** Collaborator roles holding `domain:read` on a project (authz definition bundles). */
export const DOMAIN_READ_PROJECT_ROLES = [
    'owner',
    'maintainer',
    'member',
] as const

export const MAX_QUERY_LENGTH = 100
export const DEFAULT_LIMIT_PER_KIND = 5
export const MIN_LIMIT_PER_KIND = 1
export const MAX_LIMIT_PER_KIND = 20
export const DEFAULT_PAGE_LIMIT = 20
export const MIN_PAGE_LIMIT = 1
export const MAX_PAGE_LIMIT = 100

/**
 * The caller's visibility scope: who they are, the tenant they are acting in,
 * and the two platform-role answers the source screens compute.
 */
export type SearchCallerScope = {
    readonly userId: string
    readonly organizationId: string
    readonly platformRole: string | null
    /** Rank at or above the platform `admin` row (tier/project `isPlatformAdmin`). */
    readonly platformAdmin: boolean
    /** A platform operator: superAdmin, admin or operator (tier/runtime bypass). */
    readonly platformOperator: boolean
    /** May read the incident ledger at all (inbox incident audience). */
    readonly incidentAudience: boolean
}

/**
 * Whether a platform role ranks at administrator level.
 *
 * Replicates `isPlatformAdmin` in tier/project's actor utils: the role's rank in
 * the system role table at or above the `admin` row's rank. Derivation from the
 * table, never a name list, so a renamed role fails closed.
 */
export function isPlatformAdminRole(role: string | null | undefined): boolean {
    const adminRank = SYSTEM_ROLES_TABLE.admin?.rank
    return (
        adminRank !== undefined &&
        rankInRoles(SYSTEM_ROLES_TABLE, role) >= adminRank
    )
}

/** Build the scope every kind query receives, from the session identity. */
export function scopeForCaller(input: {
    readonly userId: string
    readonly platformRole: string | null
    readonly organizationId: string
}): SearchCallerScope {
    const operator =
        input.platformRole !== null &&
        (PLATFORM_OPERATOR_ROLES as readonly string[]).includes(
            input.platformRole
        )
    return {
        userId: input.userId,
        organizationId: input.organizationId,
        platformRole: input.platformRole,
        platformAdmin: isPlatformAdminRole(input.platformRole),
        platformOperator: operator,
        incidentAudience: operator,
    }
}

/** Trim and cap the query. The contract caps at 100 too; the service re-checks. */
export function normalizeQuery(q: string): string {
    return q.trim().slice(0, MAX_QUERY_LENGTH)
}

/** The per-kind limit: default 5, clamped to 1..20, junk falls back to the default. */
export function clampLimitPerKind(value: number | undefined): number {
    if (value === undefined || !Number.isFinite(value)) {
        return DEFAULT_LIMIT_PER_KIND
    }
    return Math.min(
        MAX_LIMIT_PER_KIND,
        Math.max(MIN_LIMIT_PER_KIND, Math.trunc(value))
    )
}

/** The global page size: default 20, clamped to 1..100, junk falls back. */
export function clampPageLimit(value: number | undefined): number {
    if (value === undefined || !Number.isFinite(value)) {
        return DEFAULT_PAGE_LIMIT
    }
    return Math.min(MAX_PAGE_LIMIT, Math.max(MIN_PAGE_LIMIT, Math.trunc(value)))
}

/** A page offset clamped to a non-negative integer. */
export function clampSearchOffset(value: number | undefined): number {
    if (value === undefined || !Number.isFinite(value)) return 0
    return Math.max(0, Math.trunc(value))
}

/**
 * Escape a literal for a SQL `LIKE`/`ILIKE` pattern: backslash first (it is the
 * escape character itself), then the `%` and `_` wildcards. Without this a
 * search for `100%` would match `1000`.
 */
export function escapeLikePattern(value: string): string {
    return value
        .replace(/\\/g, '\\\\')
        .replace(/%/g, '\\%')
        .replace(/_/g, '\\_')
}

/** The contains-pattern every kind query shares: `%` + escaped literal + `%`. */
export function likeContainsPattern(query: string): string {
    return `%${escapeLikePattern(query)}%`
}

/**
 * The ranking ladder, case-insensitive:
 * 300 exact · 200 prefix · 150 word-prefix · 100 contains · 0 no match.
 */
export function scoreForQuery(query: string, candidate: string): number {
    const q = query.toLowerCase()
    const text = candidate.toLowerCase()
    if (q === '' || text === '') return 0
    if (text === q) return 300
    if (text.startsWith(q)) return 200
    const words = text.split(/[^\p{L}\p{N}]+/u).filter((word) => word !== '')
    if (words.some((word) => word.startsWith(q))) return 150
    if (text.includes(q)) return 100
    return 0
}

/** One visible row before ranking: the display fields plus every text it may match on. */
export type SearchCandidate = {
    readonly id: string
    readonly kind: SearchKind
    readonly name: string
    readonly path: string
    readonly subtitle: string | null
    readonly projectId: string | null
    /** Texts the ladder scores; the item's score is the best of them. */
    readonly scoreTexts: readonly string[]
}

function compareItems(a: SearchResultItem, b: SearchResultItem): number {
    if (a.score !== b.score) return b.score - a.score
    const byName = a.name.localeCompare(b.name)
    if (byName !== 0) return byName
    const byId = a.id.localeCompare(b.id)
    if (byId !== 0) return byId
    return a.kind.localeCompare(b.kind)
}

function emptyCounts(): Record<SearchKind, number> {
    return Object.fromEntries(searchKinds.map((kind) => [kind, 0])) as Record<
        SearchKind,
        number
    >
}

/** The zero response for an empty query: no kind is queried, nothing is counted. */
export function emptySearchResponse(query: string): SearchResponse {
    return { query, total: 0, counts: emptyCounts(), items: [] }
}

/**
 * Score, count, slice, merge — the one composition every search answers with.
 *
 * `counts` are the matching visible rows per kind BEFORE the per-kind slice;
 * `total` is their sum. Both reflect the optional kind/project filters, so a
 * filtered response never counts rows the caller did not ask to see.
 *
 * Without `offset`/`limit` each kind keeps its best `limitPerKind` rows and the
 * merged list is ordered globally by score (the historical palette contract).
 * With either `offset` or `limit` present the fully ranked matches are paged
 * globally: `[offset, offset + limit)` with limit 1..100 (default 20).
 */
export function composeSearchResults(input: {
    readonly query: string
    readonly limitPerKind: number
    readonly candidates: readonly SearchCandidate[]
    readonly kind?: SearchKind | undefined
    readonly projectId?: string | undefined
    readonly offset?: number | undefined
    readonly limit?: number | undefined
}): SearchResponse {
    const counts = emptyCounts()
    const scored: SearchResultItem[] = []
    for (const candidate of input.candidates) {
        if (input.kind !== undefined && candidate.kind !== input.kind) continue
        if (
            input.projectId !== undefined &&
            candidate.projectId !== input.projectId
        ) {
            continue
        }
        let score = 0
        for (const text of candidate.scoreTexts) {
            score = Math.max(score, scoreForQuery(input.query, text))
        }
        if (score === 0) continue
        counts[candidate.kind] += 1
        scored.push({
            id: candidate.id,
            kind: candidate.kind,
            name: candidate.name,
            path: candidate.path,
            subtitle: candidate.subtitle,
            projectId: candidate.projectId,
            score,
        })
    }

    const paginate = input.offset !== undefined || input.limit !== undefined
    let items: SearchResultItem[]
    if (paginate) {
        const offset = clampSearchOffset(input.offset)
        const limit = clampPageLimit(input.limit)
        items = scored.sort(compareItems).slice(offset, offset + limit)
    } else {
        items = []
        for (const kind of searchKinds) {
            const ofKind = scored
                .filter((item) => item.kind === kind)
                .sort(compareItems)
            items.push(...ofKind.slice(0, input.limitPerKind))
        }
        items.sort(compareItems)
    }

    return {
        query: input.query,
        total: searchKinds.reduce((sum, kind) => sum + counts[kind], 0),
        counts,
        items,
    }
}

// ── Rows the repository hands over, and their pure mapping ──────────────────

/** The project row, with the slug chain of its tree group when it has one. */
export type ProjectSearchRow = {
    readonly id: string
    readonly name: string
    readonly description: string | null
    readonly baseDomain: string | null
    readonly slugChain: readonly string[] | null
}

export type ServiceSearchRow = {
    readonly id: string
    readonly name: string
    readonly description: string | null
    readonly type: string
    readonly projectId: string
}

export type ReleaseSearchRow = {
    readonly id: string
    readonly containerName: string | null
    readonly environment: string
    readonly status: string
    readonly serviceId: string
    readonly serviceName: string
    readonly projectId: string
}

export type DatabaseSearchRow = {
    readonly id: string
    readonly name: string
    readonly engine: string
    readonly status: string
    readonly projectId: string
}

export type DomainSearchRow = {
    readonly id: string
    readonly domain: string
    readonly verificationStatus: string
    readonly projectId: string
    readonly slugChain: readonly string[] | null
}

/** `/groups/<slug chain>` — how the dashboard addresses a tree group. */
export function projectPath(slugChain: readonly string[] | null): string {
    return slugChain !== null && slugChain.length > 0
        ? `/groups/${slugChain.join('/')}`
        : '/groups'
}

/** A domain lives on its project's settings, domains section. */
export function domainPath(slugChain: readonly string[] | null): string {
    return slugChain !== null && slugChain.length > 0
        ? `${projectPath(slugChain)}?tab=settings&section=domains`
        : '/groups'
}

function nonEmpty(value: string | null): string | null {
    return value === null || value.trim() === '' ? null : value
}

export function toProjectCandidate(row: ProjectSearchRow): SearchCandidate {
    return {
        id: row.id,
        kind: 'project',
        name: row.name,
        path: projectPath(row.slugChain),
        subtitle: nonEmpty(row.description) ?? nonEmpty(row.baseDomain),
        projectId: row.id,
        scoreTexts: [row.name],
    }
}

export function toServiceCandidate(row: ServiceSearchRow): SearchCandidate {
    return {
        id: row.id,
        kind: 'service',
        name: row.name,
        path: `/services/${row.id}`,
        subtitle: nonEmpty(row.description) ?? row.type,
        projectId: row.projectId,
        scoreTexts: [row.name],
    }
}

export function toReleaseCandidate(row: ReleaseSearchRow): SearchCandidate {
    // The releases screens name a run by its container, else `run <id prefix>`
    // (the Board and releases DTOs); the service name is a match text, because
    // a person searching a service name means its runs.
    const name = row.containerName ?? `run ${row.id.slice(0, 8)}`
    return {
        id: row.id,
        kind: 'release',
        name,
        path: `/releases/${row.id}`,
        subtitle: `${row.environment} · ${row.status}`,
        projectId: row.projectId,
        scoreTexts: [name, row.serviceName],
    }
}

export function toDatabaseCandidate(row: DatabaseSearchRow): SearchCandidate {
    return {
        id: row.id,
        kind: 'database',
        name: row.name,
        path: `/databases/${row.id}`,
        subtitle: `${row.engine} · ${row.status}`,
        projectId: row.projectId,
        scoreTexts: [row.name],
    }
}

export function toDomainCandidate(row: DomainSearchRow): SearchCandidate {
    return {
        id: row.id,
        kind: 'domain',
        name: row.domain,
        path: domainPath(row.slugChain),
        subtitle: row.verificationStatus,
        projectId: row.projectId,
        scoreTexts: [row.domain],
    }
}

/**
 * Incident rows → generations → candidates, replaying the inbox read model:
 * the generation fold, the composite id and the registry title are the inbox's
 * own pure functions, so a search hit names exactly the incident the inbox
 * would list. The label is the short resource id, as the inbox list derives it.
 */
export function toIncidentCandidates(
    rows: readonly IncidentRowView[]
): SearchCandidate[] {
    return groupIncidents(rows).map((generation) => {
        const resource = parseResourceKey(generation.resourceKey)
        const label = resource.id?.slice(0, 8) ?? generation.resourceKey
        const name = incidentTitleOf(generation.eventType, label)
        return {
            id: incidentIdOf(generation.resourceKey, generation.openedAt),
            kind: 'incident' as const,
            name,
            path: `/inbox/incidents/${encodeURIComponent(incidentIdOf(generation.resourceKey, generation.openedAt))}`,
            subtitle: generation.state,
            projectId: null,
            scoreTexts: [name, generation.eventType, generation.resourceKey],
        }
    })
}

export type ScheduleSearchRow = {
    readonly id: string
    readonly serviceId: string
    readonly serviceName: string
    readonly name: string
    readonly scheduleKind: string
    readonly expression: string
    readonly enabled: boolean
    readonly projectId: string
}

export type PreviewSearchRow = {
    readonly id: string
    readonly serviceName: string
    readonly pullRequestNumber: number
    readonly repositoryFullName: string
    readonly previewName: string
    readonly status: string
    readonly projectId: string
}

export type RunbookSearchRow = {
    readonly id: string
    readonly name: string
    readonly description: string
    readonly triggerKind: string
    readonly enabled: boolean
    readonly projectId: string | null
}

export type TemplateSearchRow = {
    readonly id: string
    readonly key: string
    readonly name: string
    readonly kind: string
    readonly version: string
    readonly status: string
}

export function toScheduleCandidate(row: ScheduleSearchRow): SearchCandidate {
    return {
        id: row.id,
        kind: 'schedule',
        name: row.name,
        path: `/services/${row.serviceId}/schedules`,
        subtitle: `${row.scheduleKind} · ${row.expression}${row.enabled ? '' : ' · disabled'}`,
        projectId: row.projectId,
        scoreTexts: [row.name],
    }
}

export function toPreviewCandidate(row: PreviewSearchRow): SearchCandidate {
    const name = `${row.serviceName} #${String(row.pullRequestNumber)}`
    return {
        id: row.id,
        kind: 'preview',
        name,
        path: `/previews/${row.id}`,
        subtitle: `${row.repositoryFullName} · ${row.status}`,
        projectId: row.projectId,
        scoreTexts: [name, row.repositoryFullName, row.previewName],
    }
}

export function toRunbookCandidate(row: RunbookSearchRow): SearchCandidate {
    return {
        id: row.id,
        kind: 'runbook',
        name: row.name,
        path: `/runbooks/${row.id}`,
        subtitle:
            nonEmpty(row.description) ??
            `${row.triggerKind}${row.enabled ? '' : ' · disabled'}`,
        projectId: row.projectId,
        scoreTexts: [row.name, row.description],
    }
}

export function toTemplateCandidate(row: TemplateSearchRow): SearchCandidate {
    return {
        id: row.id,
        kind: 'template',
        name: row.name,
        path: `/templates/${row.id}`,
        subtitle: `${row.kind} · ${row.version} · ${row.status}`,
        projectId: null,
        scoreTexts: [row.name, row.key],
    }
}

/** What the controller hands the service, after the contract's coercion. */
export type SearchInput = SearchRequestQuery
export type { IncidentRowView }
