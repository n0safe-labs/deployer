import type { ServiceHistoryManifestPreview } from '@deployer/bff-contracts'

/**
 * Pure view helpers for the manifest plan tab.
 *
 * The server computes the plan: which entities and fields applying an edited manifest would
 * change. These helpers turn that report into words and rows; they hold no React and no client.
 *
 * Security: `changes[].fields[].from` and `.to` can carry literal environment values. A row
 * carries the field NAMES only — the screen must never render a plan field's values.
 */

export type ManifestPlan = ServiceHistoryManifestPreview
export type ManifestSummary = ManifestPlan['summary']
export type ManifestChange = ManifestPlan['changes'][number]
export type ManifestIssue = ManifestPlan['issues'][number]
export type ManifestAction = ManifestChange['action']

export interface ManifestChangeRow {
    readonly key: string
    readonly action: ManifestAction
    readonly entity: ManifestChange['entity']
    readonly name: string
    /** Field NAMES only; a field's `from`/`to` values never leave the report. */
    readonly fields: readonly string[]
}

/** "2 create, 1 update, 1 remove, 2 errors"; "No changes" when nothing would change. */
export function planSummary(summary: ManifestSummary): string {
    const parts: string[] = []
    if (summary.create > 0) parts.push(`${String(summary.create)} create`)
    if (summary.update > 0) parts.push(`${String(summary.update)} update`)
    if (summary.remove > 0) parts.push(`${String(summary.remove)} remove`)
    if (summary.manual > 0) parts.push(`${String(summary.manual)} manual`)
    if (summary.errors > 0) {
        parts.push(
            `${String(summary.errors)} ${summary.errors === 1 ? 'error' : 'errors'}`
        )
    }
    // `unchanged` is not a change; a plan with only unchanged rows is "No changes".
    return parts.length === 0 ? 'No changes' : parts.join(', ')
}

/**
 * Is this report the plan for exactly `text`? A report is current only when it has data and was
 * requested for the text on screen. Type predicate so the caller can drop the `undefined`.
 */
export function isPlanCurrent(
    variables: string | undefined,
    data: ManifestPlan | undefined,
    text: string
): data is ManifestPlan {
    return data !== undefined && variables === text
}

/**
 * Is there a report, but for something other than `text`? A stale report is shown as a warning
 * and never allowed to gate Apply.
 */
export function isPlanStale(
    variables: string | undefined,
    data: ManifestPlan | undefined,
    text: string
): boolean {
    return data !== undefined && variables !== text
}

/**
 * Turn the semantic changes into rows. `unchanged` rows are skipped by default; pass
 * `includeUnchanged` to honour the panel's "Show unchanged entries" switch. Field values are
 * dropped here on purpose — only names survive.
 */
export function planChangeRows(
    changes: readonly ManifestChange[],
    { includeUnchanged = false }: { includeUnchanged?: boolean } = {}
): ManifestChangeRow[] {
    return changes
        .filter((change) => includeUnchanged || change.action !== 'unchanged')
        .map((change) => ({
            key: `${change.entity}:${change.name}`,
            action: change.action,
            entity: change.entity,
            name: change.name,
            fields: change.fields.map((field) => field.field),
        }))
}

/** Split the plan's issues so each severity can be announced in its own voice. */
export function planIssuesBySeverity(issues: readonly ManifestIssue[]): {
    errors: ManifestIssue[]
    warnings: ManifestIssue[]
    infos: ManifestIssue[]
} {
    const errors: ManifestIssue[] = []
    const warnings: ManifestIssue[] = []
    const infos: ManifestIssue[] = []
    for (const issue of issues) {
        if (issue.severity === 'error') errors.push(issue)
        else if (issue.severity === 'warning') warnings.push(issue)
        else infos.push(issue)
    }
    return { errors, warnings, infos }
}

/**
 * Did the project refuse an apply because the plan hash no longer matches live state? oRPC
 * carries the HTTP status on `data` and the error code on the error itself; the BFF maps the
 * project's 409 to `CONFLICT`, so tolerate either shape (`isNotFound` follows the same rule).
 */
export function isStalePlanError(error: unknown): boolean {
    if (typeof error !== 'object' || error === null) return false
    const candidate = error as {
        code?: unknown
        status?: unknown
        data?: { status?: unknown; code?: unknown } | null
    }
    if (candidate.code === 'CONFLICT') return true
    if (candidate.status === 409) return true
    if (candidate.data?.status === 409) return true
    return candidate.data?.code === 'CONFLICT'
}
