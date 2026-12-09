import type {
    InboxIncidentPostmortemSummary,
    InboxPostmortem,
    InboxPostmortemAction,
    InboxPostmortemActionPriority,
    InboxPostmortemActionStatus,
    InboxPostmortemStatus,
    InboxPostmortemTimelineEntry,
} from '@deployer/bff-contracts'

/**
 * The postmortem state machine and its bounded fields, as pure rules.
 *
 * Ported next to the incident read model for the same reason: the transition rules,
 * the approval gate and the completion timestamp are decisions, not SQL. Keeping them
 * here lets a spec prove that no caller can skip approval or edit a published document
 * without a database and without a clock (`now` is always an argument).
 */

export const POSTMORTEM_STATUSES = [
    'draft',
    'in_review',
    'approved',
    'published',
] as const satisfies readonly InboxPostmortemStatus[]

export const ACTION_STATUSES = [
    'open',
    'in_progress',
    'done',
    'cancelled',
] as const satisfies readonly InboxPostmortemActionStatus[]

export const ACTION_PRIORITIES = [
    'low',
    'medium',
    'high',
    'urgent',
] as const satisfies readonly InboxPostmortemActionPriority[]

/** The bounds every write is checked against, independent of the HTTP schema. */
export const POSTMORTEM_LIMITS = {
    title: 200,
    summary: 20_000,
    rootCause: 20_000,
    impact: 10_000,
    detection: 10_000,
    listItems: 50,
    listItem: 500,
    timelineItems: 200,
    actionTitle: 200,
    actionDescription: 4_000,
    ownerLabel: 200,
} as const

/** One `incident_postmortems` row, as the repository hands it over. */
export type PostmortemRecord = {
    readonly id: string
    readonly incidentId: string
    readonly resourceKey: string
    readonly status: InboxPostmortemStatus
    readonly title: string | null
    readonly summary: string | null
    readonly rootCause: string | null
    readonly impact: string | null
    readonly detection: string | null
    readonly contributingFactors: readonly string[]
    readonly lessons: readonly string[]
    readonly timeline: readonly InboxPostmortemTimelineEntry[]
    readonly createdBy: string | null
    readonly updatedBy: string | null
    readonly approvedBy: string | null
    readonly approvedAt: string | null
    readonly publishedAt: string | null
    readonly rowVersion: number
    readonly createdAt: string
    readonly updatedAt: string
}

/** One `incident_postmortem_actions` row. */
export type PostmortemActionRecord = {
    readonly id: string
    readonly postmortemId: string
    readonly position: number
    readonly title: string
    readonly description: string | null
    readonly ownerUserId: string | null
    readonly ownerLabel: string | null
    readonly priority: InboxPostmortemActionPriority
    readonly status: InboxPostmortemActionStatus
    readonly dueAt: string | null
    readonly completedAt: string | null
    readonly createdBy: string | null
    readonly createdAt: string
    readonly updatedAt: string
}

/** The document fields a write can set; the repository adds lifecycle columns. */
export type PostmortemFields = {
    readonly title?: string
    readonly summary?: string
    readonly rootCause?: string
    readonly impact?: string
    readonly detection?: string
    readonly contributingFactors?: readonly string[]
    readonly lessons?: readonly string[]
    readonly timeline?: readonly InboxPostmortemTimelineEntry[]
}

export type TransitionGuard =
    { readonly ok: true } | { readonly ok: false; readonly reason: string }

const ok: TransitionGuard = { ok: true }
const refuse = (reason: string): TransitionGuard => ({ ok: false, reason })

/** Content may only change before approval. */
export function isPostmortemEditable(status: InboxPostmortemStatus): boolean {
    return status === 'draft' || status === 'in_review'
}

/** Follow-ups stay editable through approval; publishing freezes them. */
export function areActionsEditable(status: InboxPostmortemStatus): boolean {
    return status !== 'published'
}

/**
 * The document-level status move a normal update may make.
 *
 * Only draft ↔ in_review: approval and publication are separate procedures so they
 * cannot be reached by sending a status in a PATCH body.
 */
export function checkDraftTransition(
    current: InboxPostmortemStatus,
    next: 'draft' | 'in_review'
): TransitionGuard {
    if (current === next) return ok
    if (next === 'in_review') {
        return current === 'draft'
            ? ok
            : refuse(
                  `This postmortem is ${current}; only a draft can be sent for review.`
              )
    }
    return current === 'in_review'
        ? ok
        : refuse(
              `This postmortem is ${current}; only an in-review document can be sent back to draft.`
          )
}

/** Approve only from `in_review`. */
export function checkApproval(status: InboxPostmortemStatus): TransitionGuard {
    return status === 'in_review'
        ? ok
        : refuse(
              `This postmortem is ${status}; only an in-review document can be approved.`
          )
}

/** Publish only from `approved`. */
export function checkPublish(status: InboxPostmortemStatus): TransitionGuard {
    return status === 'approved'
        ? ok
        : refuse(
              `This postmortem is ${status}; only an approved document can be published.`
          )
}

/** The fields that must be written before approval can be recorded. */
export function missingApprovalFields(input: {
    readonly summary: string | null
    readonly rootCause: string | null
}): string[] {
    const missing: string[] = []
    if ((input.summary ?? '').trim() === '') missing.push('summary')
    if ((input.rootCause ?? '').trim() === '') missing.push('root cause')
    return missing
}

/**
 * `completedAt` follows `status`, never a client-supplied timestamp.
 *
 * A completed item keeps the time it first completed; reopening (or cancelling)
 * clears it, so a later completion records the later time rather than the old one.
 */
export function completedAtFor(input: {
    readonly status: InboxPostmortemActionStatus
    readonly previous: string | null
    readonly now: string
}): string | null {
    if (input.status !== 'done') return null
    return input.previous ?? input.now
}

/** The link the incident detail carries. */
export function toPostmortemSummary(
    record: PostmortemRecord,
    actions: readonly PostmortemActionRecord[]
): InboxIncidentPostmortemSummary {
    return {
        status: record.status,
        title: record.title ?? '',
        actionCount: actions.length,
        openActionCount: actions.filter(
            (action) =>
                action.status === 'open' || action.status === 'in_progress'
        ).length,
        approvedAt: record.approvedAt,
        publishedAt: record.publishedAt,
        updatedAt: record.updatedAt,
    }
}

export function toPostmortemAction(
    record: PostmortemActionRecord
): InboxPostmortemAction {
    return {
        id: record.id,
        position: record.position,
        title: record.title,
        description: record.description,
        ownerUserId: record.ownerUserId,
        ownerLabel: record.ownerLabel,
        priority: record.priority,
        status: record.status,
        dueAt: record.dueAt,
        completedAt: record.completedAt,
        createdBy: record.createdBy,
        createdAt: record.createdAt,
        updatedAt: record.updatedAt,
    }
}

/** The full document, with the stored nulls normalised to empty text for the screen. */
export function toPostmortem(
    record: PostmortemRecord,
    actions: readonly PostmortemActionRecord[],
    fallbackTitle: string
): InboxPostmortem {
    return {
        id: record.id,
        incidentId: record.incidentId,
        resourceKey: record.resourceKey,
        status: record.status,
        title: record.title ?? fallbackTitle,
        summary: record.summary ?? '',
        rootCause: record.rootCause ?? '',
        impact: record.impact ?? '',
        detection: record.detection ?? '',
        contributingFactors: [...record.contributingFactors],
        lessons: [...record.lessons],
        timeline: [...record.timeline],
        createdBy: record.createdBy,
        updatedBy: record.updatedBy,
        approvedBy: record.approvedBy,
        approvedAt: record.approvedAt,
        publishedAt: record.publishedAt,
        rowVersion: record.rowVersion,
        createdAt: record.createdAt,
        updatedAt: record.updatedAt,
        actions: actions
            .slice()
            .sort(
                (left, right) =>
                    left.position - right.position ||
                    left.createdAt.localeCompare(right.createdAt)
            )
            .map(toPostmortemAction),
    }
}

/**
 * Bound every free-text field a write carries.
 *
 * The oRPC contract already rejects an oversized body; this is the second gate, for
 * callers inside the process (a future scheduled job) and for a contract that drifts.
 * It answers every problem, not the first, so one save can be fixed in one pass.
 */
export function validatePostmortemFields(fields: PostmortemFields): string[] {
    const problems: string[] = []
    const text = (
        name: string,
        value: string | undefined,
        limit: number
    ): void => {
        if (value !== undefined && value.length > limit) {
            problems.push(`${name} is longer than ${String(limit)} characters`)
        }
    }
    text('the title', fields.title, POSTMORTEM_LIMITS.title)
    if (fields.title !== undefined && fields.title.trim() === '') {
        problems.push('the title cannot be empty')
    }
    text('the summary', fields.summary, POSTMORTEM_LIMITS.summary)
    text('the root cause', fields.rootCause, POSTMORTEM_LIMITS.rootCause)
    text('the impact', fields.impact, POSTMORTEM_LIMITS.impact)
    text('the detection', fields.detection, POSTMORTEM_LIMITS.detection)
    for (const [name, list] of [
        ['contributing factors', fields.contributingFactors],
        ['lessons', fields.lessons],
    ] as const) {
        if (list === undefined) continue
        if (list.length > POSTMORTEM_LIMITS.listItems) {
            problems.push(
                `there are more than ${String(POSTMORTEM_LIMITS.listItems)} ${name}`
            )
        }
        if (list.some((item) => item.length > POSTMORTEM_LIMITS.listItem)) {
            problems.push(
                `a ${name} entry is longer than ${String(POSTMORTEM_LIMITS.listItem)} characters`
            )
        }
    }
    if (fields.timeline !== undefined) {
        if (fields.timeline.length > POSTMORTEM_LIMITS.timelineItems) {
            problems.push(
                `the timeline has more than ${String(POSTMORTEM_LIMITS.timelineItems)} entries`
            )
        }
        if (
            fields.timeline.some(
                (entry) => entry.label.length > POSTMORTEM_LIMITS.listItem
            )
        ) {
            problems.push(
                `a timeline label is longer than ${String(POSTMORTEM_LIMITS.listItem)} characters`
            )
        }
    }
    return problems
}

/** Bound one follow-up. */
export function validateActionFields(input: {
    readonly title?: string
    readonly description?: string
    readonly ownerLabel?: string | null
}): string[] {
    const problems: string[] = []
    if (
        input.title !== undefined &&
        input.title.length > POSTMORTEM_LIMITS.actionTitle
    ) {
        problems.push(
            `the action title is longer than ${String(POSTMORTEM_LIMITS.actionTitle)} characters`
        )
    }
    if (input.title !== undefined && input.title.trim() === '') {
        problems.push('the action title cannot be empty')
    }
    if (
        input.description !== undefined &&
        input.description.length > POSTMORTEM_LIMITS.actionDescription
    ) {
        problems.push(
            `the action description is longer than ${String(POSTMORTEM_LIMITS.actionDescription)} characters`
        )
    }
    if (
        input.ownerLabel !== undefined &&
        input.ownerLabel !== null &&
        input.ownerLabel.length > POSTMORTEM_LIMITS.ownerLabel
    ) {
        problems.push(
            `the owner label is longer than ${String(POSTMORTEM_LIMITS.ownerLabel)} characters`
        )
    }
    return problems
}
