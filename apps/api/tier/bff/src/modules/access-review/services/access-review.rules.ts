import type {
    AccessReviewCampaign,
    AccessReviewCounts,
    AccessReviewDecision,
    AccessReviewGrantKind,
    AccessReviewGrantRef,
    AccessReviewItem,
    AccessReviewRecurrence,
    AccessReviewStatus,
} from '@deployer/bff-contracts'
import { sha256Hex } from '@deployer/shared-utils/hash-node'

/**
 * The pure half of an access review: counters, dates, the grant key and the export.
 *
 * Everything here is a value in, a value out. The service owns the campaign state machine and the
 * identity calls; these functions are the rules a second caller (a spec, a future worker) must be
 * able to apply without a database or a client. The end-of-month arithmetic and the canonical JSON
 * are the two places a silent difference would make an auditor's hash disagree, so both are tested
 * directly.
 */

/** The minimum an item must expose to be counted; the stored row and the contract item both fit. */
export interface ReviewItemFacts {
    readonly decision: AccessReviewDecision | null
    readonly appliedAt: Date | string | null
    readonly applyError: string | null
}

/** Real counters over real rows. `failed` counts attempts that did not apply, not undecided items. */
export function reviewCounts(
    items: readonly ReviewItemFacts[]
): AccessReviewCounts {
    let keep = 0
    let revoke = 0
    let flag = 0
    let applied = 0
    let failed = 0
    for (const item of items) {
        if (item.decision === 'keep') keep += 1
        else if (item.decision === 'revoke') {
            revoke += 1
            if (item.appliedAt !== null) applied += 1
            else if (item.applyError !== null) failed += 1
        } else if (item.decision === 'flag') flag += 1
    }
    const decided = keep + revoke + flag
    return {
        total: items.length,
        decided,
        keep,
        revoke,
        flag,
        undecided: items.length - decided,
        applied,
        failed,
    }
}

/** `overdue` is a read-model fact: a deadline passed while the campaign was still open. */
export function isOverdue(
    dueAt: Date | string | null,
    status: AccessReviewStatus,
    now: Date
): boolean {
    if (dueAt === null) return false
    if (status !== 'draft' && status !== 'active') return false
    const at = new Date(dueAt)
    return !Number.isNaN(at.getTime()) && at.getTime() < now.getTime()
}

const RECURRENCE_MONTHS: Readonly<Record<AccessReviewRecurrence, number>> = {
    none: 0,
    monthly: 1,
    quarterly: 3,
    annual: 12,
}

/**
 * The next deadline, in UTC, clamping the day to the target month.
 *
 * `2026-01-31` + one month is `2026-02-28` (or `02-29` in a leap year), never March 3. Building
 * the target from day 1 and then clamping is what avoids JavaScript's month-overflow arithmetic,
 * which would move the deadline into the following month and quietly skip a review window.
 */
export function nextOccurrence(
    from: Date,
    recurrence: AccessReviewRecurrence
): Date | null {
    const months = RECURRENCE_MONTHS[recurrence]
    if (months === 0) return null
    const target = new Date(
        Date.UTC(
            from.getUTCFullYear(),
            from.getUTCMonth() + months,
            1,
            from.getUTCHours(),
            from.getUTCMinutes(),
            from.getUTCSeconds(),
            from.getUTCMilliseconds()
        )
    )
    const lastDay = new Date(
        Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)
    ).getUTCDate()
    target.setUTCDate(Math.min(from.getUTCDate(), lastDay))
    return target
}

/**
 * The deterministic key for one grant in one campaign.
 *
 * The key includes the KIND beside the ref: a membership and a role grant can otherwise describe
 * the same person and role, and the unique index must still keep them as two reviewable facts.
 * Canonical JSON (sorted keys) is what makes the key stable across writers and restarts.
 */
export function grantKeyOf(
    kind: AccessReviewGrantKind,
    grantRef: AccessReviewGrantRef,
    subjectUserId?: string
): string {
    // A `platform_role` ref deliberately carries no grant id and no subject: every holder of
    // the same system role would hash identically and collapse into one item. Passing the
    // subject for that kind keeps one key per holder while the two-argument form (every
    // pre-existing kind) hashes exactly as it always has.
    return sha256Hex(
        canonicalJson(
            subjectUserId === undefined
                ? { grantKind: kind, grantRef }
                : { grantKind: kind, grantRef, subjectUserId }
        )
    )
}

/**
 * Stable ordering for every list, export and snapshot.
 *
 * Subject label first is the order a person reads; the grant key is the tie-break that makes two
 * items for one person reproducible. Never rely on database insertion order for evidence.
 */
export function compareReviewItems<
    T extends {
        readonly subjectLabel: string
        readonly grantKey: string
    },
>(left: T, right: T): number {
    const byLabel = left.subjectLabel.localeCompare(right.subjectLabel)
    return byLabel !== 0 ? byLabel : left.grantKey.localeCompare(right.grantKey)
}

/** Recursively sort object keys; arrays keep their order because order is data there. */
function canonicalValue(value: unknown): unknown {
    if (value instanceof Date) return value.toISOString()
    if (Array.isArray(value)) return value.map(canonicalValue)
    if (value !== null && typeof value === 'object') {
        const record = value as Readonly<Record<string, unknown>>
        const sorted: Record<string, unknown> = {}
        for (const key of Object.keys(record).sort()) {
            sorted[key] = canonicalValue(record[key])
        }
        return sorted
    }
    return value
}

/** Canonical JSON: sorted object keys, no whitespace. The input to every hash here. */
export function canonicalJson(value: unknown): string {
    return JSON.stringify(canonicalValue(value))
}

/** Canonical JSON with indentation, for the human-readable `.json` download. */
export function prettyCanonicalJson(value: unknown): string {
    return JSON.stringify(canonicalValue(value), null, 2)
}

export { sha256Hex }

/** The evidence body the hash covers. `generatedAt` and the derived `overdue` badge stay outside it. */
export interface ReviewExportCampaign {
    readonly id: string
    readonly organizationId: string
    readonly name: string
    readonly scope: AccessReviewCampaign['scope']
    readonly projectId: string | null
    readonly roleId: string | null
    readonly roleName: string | null
    readonly status: AccessReviewCampaign['status']
    readonly recurrence: AccessReviewCampaign['recurrence']
    readonly dueAt: string | null
    readonly reviewerUserIds: readonly string[]
    readonly createdBy: string
    readonly startedAt: string | null
    readonly completedAt: string | null
    readonly previousCampaignId: string | null
    readonly nextDueAt: string | null
    readonly createdAt: string
    readonly updatedAt: string
    readonly counts: AccessReviewCampaign['counts']
}

export interface ReviewExportBody {
    readonly campaign: ReviewExportCampaign
    readonly items: readonly AccessReviewItem[]
}

/**
 * The campaign fields that are EVIDENCE.
 *
 * `overdue` is deliberately excluded: it is derived from the clock, so including it would change
 * the hash of an unchanged review the moment its deadline passed. The export's bytes must answer
 * "what did this campaign record", and a badge is not a record.
 */
export function exportCampaignOf(
    campaign: AccessReviewCampaign
): ReviewExportCampaign {
    return {
        id: campaign.id,
        organizationId: campaign.organizationId,
        name: campaign.name,
        scope: campaign.scope,
        projectId: campaign.projectId,
        roleId: campaign.roleId,
        roleName: campaign.roleName,
        status: campaign.status,
        recurrence: campaign.recurrence,
        dueAt: campaign.dueAt,
        reviewerUserIds: campaign.reviewerUserIds,
        createdBy: campaign.createdBy,
        startedAt: campaign.startedAt,
        completedAt: campaign.completedAt,
        previousCampaignId: campaign.previousCampaignId,
        nextDueAt: campaign.nextDueAt,
        createdAt: campaign.createdAt,
        updatedAt: campaign.updatedAt,
        counts: campaign.counts,
    }
}

export function reviewExportHash(body: ReviewExportBody): string {
    return sha256Hex(canonicalJson(body))
}

function csvCell(value: string | number | boolean | null): string {
    if (value === null) return ''
    let cell = String(value)
    // A leading formula marker is quoted as text, the same guard the audit export uses.
    if (/^[=+\-@\t\r]/.test(cell)) cell = `'${cell}`
    return /[",\n\r]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell
}

const CSV_HEADER = [
    'campaign_id',
    'campaign_name',
    'campaign_status',
    'campaign_scope',
    'project_id',
    'recurrence',
    'due_at',
    'item_id',
    'subject',
    'subject_user_id',
    'grant_kind',
    'role',
    'scope',
    'scope_id',
    'group_name',
    'decision',
    'decided_by',
    'decided_at',
    'note',
    'applied_at',
    'apply_error',
    'last_used_at',
    'revocable',
    'grant_key',
    'content_hash',
] as const

/**
 * One row per item, with the campaign repeated so the file stands alone.
 *
 * Sorted here again rather than trusting the caller: an export that changes row order between two
 * reads is not evidence, even if the rows are identical.
 */
export function reviewExportCsv(
    body: ReviewExportBody,
    contentHash: string
): string {
    const { campaign } = body
    const lines: string[] = [CSV_HEADER.join(',')]
    for (const item of [...body.items].sort(compareReviewItems)) {
        lines.push(
            [
                campaign.id,
                campaign.name,
                campaign.status,
                campaign.scope,
                campaign.projectId,
                campaign.recurrence,
                campaign.dueAt,
                item.id,
                item.subjectLabel,
                item.subjectUserId,
                item.grantKind,
                item.grantSnapshot.role,
                item.grantSnapshot.scope,
                item.grantRef.scopeId,
                item.grantSnapshot.groupName,
                item.decision,
                item.decidedBy,
                item.decidedAt,
                item.note,
                item.appliedAt,
                item.applyError,
                item.grantSnapshot.lastUsedAt,
                item.grantSnapshot.revocable,
                item.grantKey,
                contentHash,
            ]
                .map(csvCell)
                .join(',')
        )
    }
    return `${lines.join('\n')}\n`
}

/** `access-review-2026-12-10-<short campaign id>.json`. */
export function reviewExportFilename(
    now: Date,
    campaignId: string,
    format: 'json' | 'csv'
): string {
    return `access-review-${now.toISOString().slice(0, 10)}-${campaignId.slice(0, 8)}.${format}`
}

/** The organization roles that may act as reviewers on a campaign. */
export const REVIEWER_CAPABLE_ROLES: readonly string[] = ['owner', 'admin']

/** Why a member who is not an owner or admin cannot review, in the directory's words. */
export const REVIEWER_CAPABILITY_REASON =
    'Reviewers need an organization owner or admin role.'

/** Whether a live organization membership role may act as a reviewer. */
export function reviewerCapabilityOf(role: string | null): {
    readonly capable: boolean
    readonly reason: string | null
} {
    const normalized = role?.trim().toLowerCase() ?? ''
    const capable = REVIEWER_CAPABLE_ROLES.includes(normalized)
    return {
        capable,
        reason: capable ? null : REVIEWER_CAPABILITY_REASON,
    }
}

/** The dependency a reminder refusal names while the BFF has no mail transport. */
export const REMINDER_MAIL_TRANSPORT_DEPENDENCY = 'mail_transport_missing'

/** The operator-facing reminder refusal sentence; never claims a reminder was sent. */
export const REMINDER_MAIL_TRANSPORT_REASON =
    'mail_transport_missing: Reminder email cannot be sent because no mail transport is configured in the BFF. Notify reviewers manually (mail client) and record the reminder manually.'

/** A hard cap on one project's group subtree snapshot, so malformed trees cannot grow unbounded. */
export const MAX_PROJECT_GROUP_SNAPSHOT_GROUPS = 10_000

/** One group row in a project subtree snapshot. */
export interface GroupSubtreeNode {
    readonly id: string
    readonly name: string
    readonly projectId?: string | null
}

/**
 * Walk a project's group subtree breadth-first, without a depth cap.
 *
 * `seen` terminates cycles and malformed duplicate parents; a child stamped with another project
 * is skipped at the project boundary. The cap returns `truncated: true` instead of silently
 * omitting groups, so the caller can fail loudly rather than report an incomplete snapshot.
 */
export async function traverseGroupSubtree<T extends GroupSubtreeNode>(
    roots: readonly T[],
    childrenOf: (parentIds: readonly string[]) => Promise<readonly T[]>,
    options: {
        readonly projectId: string
        readonly maxGroups?: number
    }
): Promise<{
    readonly groups: readonly T[]
    readonly rootIds: ReadonlySet<string>
    readonly truncated: boolean
}> {
    const maxGroups = options.maxGroups ?? MAX_PROJECT_GROUP_SNAPSHOT_GROUPS
    const nodes = new Map<string, T>()
    const rootIds = new Set<string>()
    for (const root of roots) {
        if (nodes.has(root.id)) continue
        if (nodes.size >= maxGroups) {
            return { groups: [...nodes.values()], rootIds, truncated: true }
        }
        nodes.set(root.id, root)
        rootIds.add(root.id)
    }
    let frontier = [...rootIds]
    while (frontier.length > 0) {
        const children = await childrenOf(frontier)
        const next: string[] = []
        for (const child of children) {
            if (
                child.projectId !== undefined &&
                child.projectId !== null &&
                child.projectId !== options.projectId
            ) {
                continue
            }
            if (nodes.has(child.id)) continue
            if (nodes.size >= maxGroups) {
                return { groups: [...nodes.values()], rootIds, truncated: true }
            }
            nodes.set(child.id, child)
            next.push(child.id)
        }
        frontier = next
    }
    return { groups: [...nodes.values()], rootIds, truncated: false }
}
