import type {
    ReleaseComparison,
    ReleaseDiagnosisEvidence,
    ReleaseDiagnosisSeverity,
    ReleaseListInput,
    ReleaseLogs,
    ReleasePassportManifest,
    ReleasePassportTimelineEntry,
    ReleaseQueueDeadLetterReason,
} from '@deployer/bff-contracts'
import type { SortState } from '@deployer/ui/dashboard'

import { mergeStreamItems } from '@/lib/query/stream-feed/stream-feed'

/** Every status the ledger can filter by, with the operator's word for it. */
export const STATUS_OPTIONS = [
    { value: 'all', label: 'Any status' },
    { value: 'awaiting_approval', label: 'Waiting for approval' },
    { value: 'pending', label: 'Pending' },
    { value: 'queued', label: 'Queued' },
    { value: 'building', label: 'Building' },
    { value: 'deploying', label: 'Deploying' },
    { value: 'success', label: 'Live' },
    { value: 'failed', label: 'Failed' },
    { value: 'cancelled', label: 'Cancelled' },
] as const

export type StatusFilter = (typeof STATUS_OPTIONS)[number]['value']

export const STATUS_VALUES = STATUS_OPTIONS.map((option) => option.value)

/** The environment names every project starts with. A custom one still filters, from the URL. */
export const ENVIRONMENT_OPTIONS = [
    { value: 'all', label: 'Any environment' },
    { value: 'production', label: 'Production' },
    { value: 'staging', label: 'Staging' },
    { value: 'preview', label: 'Preview' },
    { value: 'development', label: 'Development' },
] as const

/** The columns the runtime can sort by. Anything else would sort one page and call it the list. */
export const SORTABLE = ['createdAt', 'status'] as const

export interface LedgerState {
    q: string
    status: string
    env: string
    service: string
    sort: SortState | null
    offset: number
    limit: number
}

/** URL state to the procedure's query: defaults and "all" are left out. */
export function ledgerInput(state: LedgerState): ReleaseListInput {
    const sort = state.sort
    const sortBy =
        sort !== null && (SORTABLE as readonly string[]).includes(sort.id)
            ? (sort.id as (typeof SORTABLE)[number])
            : 'createdAt'
    const text = state.q.trim()
    return {
        sortBy,
        sortDirection: sort?.direction ?? 'desc',
        limit: state.limit,
        offset: state.offset,
        ...(text === '' ? {} : { q: text }),
        ...(state.status === 'all'
            ? {}
            : { status: state.status as Exclude<StatusFilter, 'all'> }),
        ...(state.env === 'all' ? {} : { environment: state.env }),
        ...(state.service === '' ? {} : { serviceId: state.service }),
    }
}

/** The first seven characters of a commit, or null when there is none. */
export function shortCommit(commit: string | null): string | null {
    return commit === null || commit === '' ? null : commit.slice(0, 7)
}

/** "main at 3fa2c1d", "main", "3fa2c1d" or null: what a person would say about the source. */
export function sourceLabel(
    branch: string | null,
    commit: string | null
): string | null {
    const short = shortCommit(commit)
    if (branch !== null && short !== null) return `${branch} at ${short}`
    return branch ?? short
}

/**
 * What a row should SAY about where the release came from.
 *
 * A release is a deployment attempt, and attempts do not all carry the same facts: a
 * git release has a branch and a commit, an uploaded bundle has a file name, an image
 * has a tag and a digest. Showing "—" for the missing ones (or showing a commit that
 * only the git rows have) is what made every row look alike; each shape answers with
 * the two lines that describe IT.
 */
export interface ReleaseSourceFacts {
    /** The line a reader scans: branch, file name or image tag. */
    primary: string
    /** The detail under it: commit, PR, digest or source name. */
    secondary: string | null
    /** A short badge for the family (GitHub, GitLab, upload, image). */
    badge: string
}

export function releaseSourceFacts(row: {
    source: string
    branch: string | null
    commit: string | null
    pullRequestNumber: number | null
    fileName: string | null
    image: string | null
    imageDigest: string | null
}): ReleaseSourceFacts {
    const short = shortCommit(row.commit)
    if (
        row.source === 'github' ||
        row.source === 'gitlab' ||
        row.source === 'git'
    ) {
        const badge =
            row.source === 'github'
                ? 'GitHub'
                : row.source === 'gitlab'
                  ? 'GitLab'
                  : 'Git'
        const details = [
            row.pullRequestNumber === null
                ? null
                : `#${String(row.pullRequestNumber)}`,
            short,
        ].filter((part): part is string => part !== null)
        return {
            primary: row.branch ?? short ?? 'Repository',
            secondary: details.length === 0 ? null : details.join(' · '),
            badge,
        }
    }
    if (row.source === 'upload') {
        return {
            primary: row.fileName ?? 'Uploaded bundle',
            secondary: 'Uploaded archive',
            badge: 'Upload',
        }
    }
    // `custom` is how an image-sourced service is stored.
    const image = row.image ?? null
    const tag = image === null ? null : (image.split('/').pop() ?? image)
    const digest =
        row.imageDigest === null
            ? null
            : row.imageDigest.replace(/^sha256:/, '').slice(0, 12)
    const primary = tag ?? 'Prebuilt image'
    return {
        primary,
        // No digest (a local image, or a row from before digests were recorded): the
        // image reference itself is the only detail, and repeating the line adds nothing.
        secondary:
            digest !== null
                ? `sha256:${digest}`
                : image !== null && image !== primary
                  ? image
                  : null,
        badge: 'Image',
    }
}

/** Where a successful release answers, host only; null for anything that is not live. */
export function releaseWhere(row: {
    status: string
    domainUrl: string | null
}): string | null {
    if (row.status !== 'success' || row.domainUrl === null) return null
    try {
        return new URL(row.domainUrl).host
    } catch {
        return row.domainUrl
    }
}

/** The one line that explains a release that did not succeed, or null when it is fine. */
export function releaseFailure(row: {
    status: string
    summary: string | null
}): string | null {
    if (row.status !== 'failed' && row.status !== 'cancelled') return null
    const summary = row.summary?.trim() ?? ''
    return summary === '' ? null : summary
}

/** The queue job statuses that mean the job is still moving. */
const LIVE_QUEUE_STATUS = new Set(['queued', 'claimed', 'running'])

/**
 * The runtime's live queue job for one release, or null when the snapshot has none.
 *
 * A release keeps its job rows after it settles, so only the live statuses match anything:
 * a succeeded job is history, not "where this release is now".
 */
export function releaseQueueJob<
    T extends { releaseId: string | null; status: string },
>(jobs: readonly T[], releaseId: string): T | null {
    return (
        jobs.find(
            (job) =>
                job.releaseId === releaseId && LIVE_QUEUE_STATUS.has(job.status)
        ) ?? null
    )
}

/** The per-project concurrency limit the runtime reports, or null when it reports none. */
export function projectLimit(snapshot: {
    slots: { perProject: number | null }
}): number | null {
    return snapshot.slots.perProject
}

/** "2 of 3 running · 1 waiting", or "2 running · 1 waiting" without a reported limit. */
export function projectSlotText(
    running: number,
    waiting: number,
    limit: number | null
): string {
    return limit === null
        ? `${String(running)} running · ${String(waiting)} waiting`
        : `${String(running)} of ${String(limit)} running · ${String(waiting)} waiting`
}

/**
 * The queue's counts in one sentence. A count the runtime did not report is a dash, never 0:
 * an unread queue is not an idle one.
 */
export function queueCountsWords(counts: {
    waiting: number | null
    running: number | null
    blocked: number | null
}): string {
    const value = (count: number | null) =>
        count === null ? '—' : String(count)
    return `${value(counts.waiting)} waiting, ${value(counts.running)} running, ${value(counts.blocked)} blocked.`
}

/** How a dead-letter reason reads to an operator, not the runtime's enum. */
const DEAD_LETTER_REASON_WORDS: Record<ReleaseQueueDeadLetterReason, string> = {
    max_attempts_exceeded: 'Retries exhausted',
    non_retryable_error: 'Not retryable',
    manual_dead_letter: 'Moved by hand',
    expired: 'Expired',
    poison_payload: 'Poison payload',
}

export function deadLetterReasonWords(
    reason: ReleaseQueueDeadLetterReason
): string {
    return DEAD_LETTER_REASON_WORDS[reason]
}

/** The dead-letter reason filter: every enum value, plus "any". */
export const DEAD_LETTER_REASON_OPTIONS = [
    { value: 'any', label: 'Any reason' },
    { value: 'max_attempts_exceeded', label: 'Retries exhausted' },
    { value: 'non_retryable_error', label: 'Not retryable' },
    { value: 'manual_dead_letter', label: 'Moved by hand' },
    { value: 'expired', label: 'Expired' },
    { value: 'poison_payload', label: 'Poison payload' },
] as const

export const DEAD_LETTER_REASON_VALUES = DEAD_LETTER_REASON_OPTIONS.map(
    (option) => option.value
)

/** The dead-letter job-type filter: every type the queue runs, plus "any". */
export const DEAD_LETTER_TYPE_OPTIONS = [
    { value: 'any', label: 'Any type' },
    { value: 'deploy', label: 'Deploy' },
    { value: 'rollback', label: 'Rollback' },
    { value: 'retry', label: 'Retry' },
    { value: 'reconcile', label: 'Reconcile' },
    { value: 'cleanup', label: 'Cleanup' },
] as const

export const DEAD_LETTER_TYPE_VALUES = DEAD_LETTER_TYPE_OPTIONS.map(
    (option) => option.value
)

/**
 * Whether this release's build can be deployed again without rebuilding.
 *
 * Only a settled success has a sealed image the runtime recorded; a release that is
 * still moving (or never succeeded) has nothing to replay.
 */
export function releaseRedeployable(release: {
    status: string
    inFlight: boolean
}): boolean {
    return release.status === 'success' && !release.inFlight
}

/**
 * The shared status mark's tone for one passport timeline entry.
 *
 * Orange means work in flight, so a warning is not orange: the entry's own word says
 * "Warning" and the mark stays idle. Only a completed step is `live`, and only an
 * error is `fault`.
 */
export function passportTimelineTone(
    tone: ReleasePassportTimelineEntry['tone']
): 'live' | 'motion' | 'fault' | 'idle' {
    return tone === 'success' ? 'live' : tone === 'error' ? 'fault' : 'idle'
}

/** The integrity state as a word and a tone; a refused manifest is never "verified". */
export function manifestIntegrityLabel(
    integrity: ReleasePassportManifest['integrity']
): { word: string; tone: 'live' | 'fault' } {
    return integrity === 'verified'
        ? { word: 'Verified', tone: 'live' }
        : integrity === 'missing'
          ? { word: 'Missing', tone: 'fault' }
          : integrity === 'tampered'
            ? { word: 'Tampered', tone: 'fault' }
            : { word: 'Foreign', tone: 'fault' }
}

/** One row of the passport's comparison, in the release page's vocabulary. */
export interface ComparisonRow {
    readonly label: string
    /** A one-line value for a scalar fact; environment rows also carry `keys`. */
    readonly value: string
    /** Environment keys, rendered as badges; absent for scalar facts. */
    readonly keys?: readonly string[]
    /** The badge tone for an environment row. */
    readonly tone?: 'live' | 'fault' | 'motion'
}

/**
 * What changed since the previous successful deployment, as rows.
 *
 * The image, plan hash and branch rows always exist (a same-value row says
 * "Unchanged"); an environment category appears only when it has keys, so an empty
 * diff is not three silent headings. Values are the recorded ones, never an inference.
 */
export function comparisonRows(comparison: ReleaseComparison): ComparisonRow[] {
    const rows: ComparisonRow[] = [
        {
            label: 'Image',
            value: comparison.image.changed
                ? `${comparison.image.from ?? 'unknown'} → ${comparison.image.to ?? 'unknown'}`
                : 'Unchanged',
        },
        {
            label: 'Plan hash',
            value: comparison.planHash.changed
                ? `${comparison.planHash.from ?? 'unknown'} → ${comparison.planHash.to ?? 'unknown'}`
                : 'Unchanged',
        },
        {
            label: 'Branch',
            value: comparison.branch.changed
                ? `${comparison.branch.from ?? 'unknown'} → ${comparison.branch.to ?? 'unknown'}`
                : (comparison.branch.to ?? 'Same branch'),
        },
    ]

    const environment: readonly [
        string,
        readonly string[],
        NonNullable<ComparisonRow['tone']>,
    ][] = [
        ['Added', comparison.environment.added, 'live'],
        ['Removed', comparison.environment.removed, 'fault'],
        ['Changed', comparison.environment.changed, 'motion'],
    ]
    for (const [label, keys, tone] of environment) {
        if (keys.length === 0) continue
        rows.push({ label, value: keys.join(', '), keys, tone })
    }
    return rows
}

/**
 * How a diagnosis finding's severity reads. A blocker is the failed release; a
 * warning is a probable cause the evidence cannot fully prove; info is context
 * (a completed automatic rollback, for instance). Colour never carries it alone.
 */
export const DIAGNOSIS_SEVERITY: Record<
    ReleaseDiagnosisSeverity,
    { tone: 'fault' | 'idle'; word: string }
> = {
    blocker: { tone: 'fault', word: 'Blocker' },
    warning: { tone: 'idle', word: 'Warning' },
    info: { tone: 'idle', word: 'Info' },
}

/** Where one evidence snippet came from, in the words of the release record. */
export function diagnosisEvidenceSource(
    evidence: Pick<
        ReleaseDiagnosisEvidence,
        'source' | 'phase' | 'step' | 'level'
    >
): string {
    if (evidence.source === 'error') return 'Deployment error'
    if (evidence.source === 'health') {
        return evidence.step === null
            ? 'Health record'
            : `Health record · ${evidence.step}`
    }
    if (evidence.source === 'metadata') {
        return evidence.step === null
            ? 'Recorded metadata'
            : `Recorded metadata · ${evidence.step}`
    }
    const phase = evidence.phase ?? 'unknown phase'
    const step = evidence.step === null ? '' : ` · ${evidence.step}`
    return `Log · ${phase}${step}`
}

/** A one-line count for the panel header: never "0 causes" when the log was simply unremarkable. */
export function diagnosisCount(findings: readonly unknown[]): string {
    return findings.length === 0
        ? 'No specific pattern'
        : `${String(findings.length)} finding${findings.length === 1 ? '' : 's'}`
}

/** The label of a release in a sentence: its service when known, else its own name. */
export function releaseTitle(release: {
    serviceName: string | null
    name: string
    environment: string
}): string {
    return `${release.serviceName ?? release.name} in ${release.environment}`
}

/** The decision a person recorded on a release approval. */
export type ApprovalVoteDecision = 'approved' | 'rejected' | 'break_glass'

/**
 * How far an approval gate has got: "1 of 2 approvals".
 *
 * A gate that needs one approval says so without the arithmetic; a gate that needs
 * none cannot exist, so a single-approval request reads truthfully before and after.
 */
export function approvalProgressLabel(progress: {
    approvals: number
    requiredApprovals: number
}): string {
    const required = Math.max(1, progress.requiredApprovals)
    if (required === 1) {
        return progress.approvals >= 1 ? '1 approval' : '0 of 1 approval'
    }
    return `${String(progress.approvals)} of ${String(required)} approvals`
}

const APPROVAL_VOTE_LABEL: Record<ApprovalVoteDecision, string> = {
    approved: 'Approved',
    rejected: 'Rejected',
    break_glass: 'Break glass',
}

/** A recorded vote in the words the approval panel uses. */
export function approvalVoteLabel(decision: ApprovalVoteDecision): string {
    return APPROVAL_VOTE_LABEL[decision]
}

/** A voter's name to this reader: "You" for their own vote, else the recorded name. */
export function approvalVoteName(
    vote: { userId: string; name: string | null },
    viewerId: string | null
): string {
    if (viewerId !== null && vote.userId === viewerId) return 'You'
    return vote.name ?? 'Someone'
}

export const RANGE_OPTIONS = [
    { value: '1d', label: '24 hours' },
    { value: '3d', label: '3 days' },
    { value: '7d', label: '7 days' },
    { value: '30d', label: '30 days' },
    { value: '90d', label: '90 days' },
] as const

export const RANGE_VALUES = RANGE_OPTIONS.map((option) => option.value)

/** The window's name in a sentence: "the previous 7 days". */
export function rangeWords(range: string): string {
    return range === '1d'
        ? '24 hours'
        : range === '3d'
          ? '3 days'
          : range === '7d'
            ? '7 days'
            : range === '30d'
              ? '30 days'
              : '90 days'
}

/**
 * How a count moved against the window before it. `null` for the earlier window says "no earlier
 * data", never "up from zero": an unread window is not an empty one.
 */
export function changeSentence(
    current: number,
    previous: number | null,
    range: string
): string {
    if (previous === null) return 'No earlier data to compare with'
    const window = `the previous ${rangeWords(range)}`
    const diff = current - previous
    if (diff === 0) return `Same as ${window}`
    return `${String(Math.abs(diff))} ${diff > 0 ? 'more' : 'fewer'} than ${window}`
}

/** A rate as "93%", or null when nothing backs it. */
export function percentLabel(rate: number | null): string | null {
    return rate === null ? null : `${String(Math.round(rate))}%`
}

/**
 * Split one recorded log row into one row per visual line.
 *
 * The runtime batches up to 32 build lines into a single log row, and the BFF keeps that
 * batch as one `text`. Rendering it as one `LogLine` squeezed every line into a single
 * 20px row. Splitting here keeps the recorded row's `at`/`level`/`phase` and gives each
 * visual line its own stable id, so the viewer can virtualise them honestly.
 */
export function splitLogBatch<T extends { id: string; text: string }>(
    line: T
): T[] {
    const parts = line.text.replace(/\r\n/g, '\n').split('\n')
    if (parts.length > 1 && parts[parts.length - 1] === '') parts.pop()
    return parts.map((text, index) => ({
        ...line,
        id: `${line.id}:${String(index)}`,
        text,
    }))
}

/** The live log window: oldest first, de-duplicated by row id, bounded like the read. */
export function mergeReleaseLogLines(
    previous: ReleaseLogs['lines'],
    incoming: ReleaseLogs['lines'],
    limit = 1000
): ReleaseLogs['lines'] {
    return mergeStreamItems(previous, incoming, {
        limit,
        at: (line) => line.at,
        order: 'oldest-first',
    })
}
