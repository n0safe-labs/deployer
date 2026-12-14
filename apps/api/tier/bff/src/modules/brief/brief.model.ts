import type {
    BriefDelta,
    BriefSection,
    BriefSectionKey,
    BriefTone,
    BriefWindow,
} from '@deployer/bff-contracts/modules/brief'

import { toDashboardRoute } from '../dashboard-routes'

/**
 * The pure brief rules the service, the repository mapping and the specs
 * share.
 *
 * ── WHY THE WINDOW IS HALF-OPEN ─────────────────────────────────────────────
 * `[from, to)` is the one window shape that tiles without gaps or double
 * counts: a delta exactly at the mark belongs to THIS brief (the operator
 * has not seen anything at or after their last ack), and a delta exactly at
 * `now` belongs to the NEXT one. `inWindow` is that rule, stated once; the
 * repository's SQL (`>=` / `<`) is its translation, and the specs pin both
 * edges.
 *
 * ── WHY A FAILED SECTION IS NOT AN EMPTY SECTION ────────────────────────────
 * `okSection` (read, counted) and `failedSection` (not read, reason named)
 * are the only two shapes a section takes, plus the first-visit shape whose
 * reason is the missing mark. `computeEmpty` requires every section `ok` —
 * a brief with a dead source is never "nothing changed".
 */

/** Per-section item cap: `total` stays exact, `items` stays bounded. */
export const BRIEF_ITEM_CAP = 10

/** The reason every section carries on a first visit (no stored mark). */
export const FIRST_VISIT_REASON = 'no earlier visit recorded'

export const BRIEF_SECTION_TITLES: Record<BriefSectionKey, string> = {
    deployments: 'Deployments',
    services: 'Services',
    faults: 'Faults',
    config: 'Config',
    members: 'Members',
}

export const BRIEF_SECTION_KEYS: readonly BriefSectionKey[] = [
    'deployments',
    'services',
    'faults',
    'config',
    'members',
]

/** The stored mark as the repository returns it. Timestamps are ISO. */
export type BriefMarkRecord = {
    readonly userId: string
    readonly lastSeenAt: string
    readonly updatedAt: string
}

/** One deployment row inside the window, as the repository returns it. */
export type DeploymentDeltaRecord = {
    readonly id: string
    readonly containerName: string | null
    readonly environment: string
    readonly status: string
    readonly deployCompletedAt: string | null
    readonly updatedAt: string
}

/** One project-activity row inside the window, as the repository returns it. */
export type ActivityDeltaRecord = {
    readonly id: string
    readonly kind: string
    readonly projectId: string
    readonly resourceLabel: string | null
    readonly href: string
    readonly detail: string | null
    readonly actorId: string | null
    readonly createdAt: string
}

/**
 * One shared attention row, as the repository returns it. Per-user rows
 * (`user_id` set) never reach this type: the repository filters them out,
 * because a personal override is not a platform fault.
 */
export type AttentionDeltaRecord = {
    readonly id: string
    readonly kind: string
    readonly severity: string
    readonly title: string
    readonly detail: string
    readonly href: string
    readonly firstSeenAt: string
    readonly resolvedAt: string | null
}

/** Whether `at` falls in `[window.from, window.to)`. Null/unparseable is out. */
export function inWindow(at: string | null, window: BriefWindow): boolean {
    if (at === null) return false
    const instant = Date.parse(at)
    if (Number.isNaN(instant)) return false
    return instant >= Date.parse(window.from) && instant < Date.parse(window.to)
}

/** Deployment statuses that finished inside the window (the delta's vocabulary). */
export function isTerminalDeploymentStatus(status: string): boolean {
    return status === 'success' || status === 'failed' || status === 'cancelled'
}

export function deploymentTone(status: string): BriefTone {
    if (status === 'success') return 'good'
    if (status === 'failed' || status === 'cancelled') return 'bad'
    return 'neutral'
}

/**
 * Where a delta opens in the dashboard.
 *
 * Stored hrefs are written by the owning action and are already v2 routes
 * today (`/services/<id>`, `/projects/<id>`), so they pass through exactly
 * as stored. A legacy `/dashboard/…` href is translated once, here, the
 * same way the Board translates attention hrefs; anything else (empty, not
 * a path) falls back rather than linking nowhere.
 */
export function briefRoute(
    href: string,
    fallback: string | null
): string | null {
    const trimmed = href.trim()
    if (trimmed === '') return fallback
    if (trimmed.startsWith('/dashboard')) return toDashboardRoute(trimmed)
    if (trimmed.startsWith('/')) return trimmed
    return fallback
}

/** One finished deployment as a delta: at its completion (or last update). */
export function toDeploymentDelta(record: DeploymentDeltaRecord): BriefDelta {
    return {
        id: record.id,
        kind: record.status,
        title: record.containerName ?? `run ${record.id.slice(0, 8)}`,
        detail: `${record.environment} · ${record.status}`,
        at: record.deployCompletedAt ?? record.updatedAt,
        to: `/releases?run=${encodeURIComponent(record.id)}`,
        tone: deploymentTone(record.status),
    }
}

/** A created/deleted service as a delta. */
export function toServiceDelta(record: ActivityDeltaRecord): BriefDelta {
    return {
        id: record.id,
        kind: record.kind,
        title:
            record.resourceLabel ??
            record.detail ??
            (record.kind === 'service_deleted'
                ? 'Service deleted'
                : 'Service created'),
        detail: record.detail,
        at: record.createdAt,
        to: briefRoute(record.href, `/projects/${record.projectId}`),
        tone: record.kind === 'service_created' ? 'good' : 'neutral',
    }
}

/** An applied config as a delta. */
export function toConfigDelta(record: ActivityDeltaRecord): BriefDelta {
    return {
        id: record.id,
        kind: record.kind,
        title: record.resourceLabel ?? record.detail ?? 'Config applied',
        detail: record.detail,
        at: record.createdAt,
        to: briefRoute(record.href, `/projects/${record.projectId}`),
        tone: 'neutral',
    }
}

/**
 * A member addition as a delta. The title names the actor when the identity
 * read resolved them; otherwise it says a member was added — never an
 * invented name.
 */
export function toMemberDelta(
    record: ActivityDeltaRecord,
    actorName: string | null
): BriefDelta {
    return {
        id: record.id,
        kind: record.kind,
        title:
            actorName !== null && actorName !== ''
                ? `${actorName} added a member`
                : 'A member was added',
        detail: record.detail,
        at: record.createdAt,
        to: briefRoute(record.href, `/projects/${record.projectId}`),
        tone: 'good',
    }
}

/** A newly-seen shared fault as a delta: bad when blocking, neutral otherwise. */
export function toNewFaultDelta(record: AttentionDeltaRecord): BriefDelta {
    return {
        id: record.id,
        kind: record.kind,
        title: record.title,
        detail: record.detail,
        at: record.firstSeenAt,
        to: briefRoute(record.href, null),
        tone: record.severity === 'blocking' ? 'bad' : 'neutral',
    }
}

/** A resolved shared fault as a delta: always good news, at its resolution. */
export function toResolvedFaultDelta(record: AttentionDeltaRecord): BriefDelta {
    return {
        id: `${record.id}:resolved`,
        kind: `${record.kind}_resolved`,
        title: record.title,
        detail: record.detail,
        at: record.resolvedAt ?? record.firstSeenAt,
        to: briefRoute(record.href, null),
        tone: 'good',
    }
}

/**
 * The faults section's items: new faults (first seen in the window) and
 * resolutions (resolved in the window), merged newest-first and capped. A
 * row that both appeared and resolved inside the window yields both deltas.
 */
export function mergeFaultDeltas(
    newRows: readonly AttentionDeltaRecord[],
    resolvedRows: readonly AttentionDeltaRecord[],
    window: BriefWindow,
    limit: number = BRIEF_ITEM_CAP
): BriefDelta[] {
    const deltas = [
        ...newRows
            .filter((row) => inWindow(row.firstSeenAt, window))
            .map(toNewFaultDelta),
        ...resolvedRows
            .filter((row) => inWindow(row.resolvedAt, window))
            .map(toResolvedFaultDelta),
    ]
    deltas.sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
    return deltas.slice(0, limit)
}

/** A section whose source answered: items (capped) over the real `total`. */
export function okSection(
    key: BriefSectionKey,
    items: readonly BriefDelta[],
    total: number
): BriefSection {
    return {
        key,
        title: BRIEF_SECTION_TITLES[key],
        items: [...items],
        total,
        ok: true,
        reason: null,
    }
}

/** A section whose source could not be read: empty-looking, but named. */
export function failedSection(
    key: BriefSectionKey,
    reason: string
): BriefSection {
    return {
        key,
        title: BRIEF_SECTION_TITLES[key],
        items: [],
        total: 0,
        ok: false,
        reason,
    }
}

/** Every section as a first visit reports it: nothing read, the mark missing. */
export function firstVisitSections(): BriefSection[] {
    return BRIEF_SECTION_KEYS.map((key) =>
        failedSection(key, FIRST_VISIT_REASON)
    )
}

/**
 * The brief-level empty verdict: every section read successfully and counted
 * zero. A failed section (or a first visit, whose sections are not `ok`)
 * makes it false — "nothing changed" is only ever said on full evidence.
 */
export function computeEmpty(sections: readonly BriefSection[]): boolean {
    return sections.every((section) => section.ok && section.total === 0)
}
