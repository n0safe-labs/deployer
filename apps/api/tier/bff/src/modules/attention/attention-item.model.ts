import type { InboxAttentionItem } from '@deployer/bff-contracts'
import type {
    IdentityAttentionItemKind as AttentionItemKind,
    IdentityAttentionItemSourceType as AttentionItemSourceType,
} from '@deployer/identity-contracts'

/** The two levels the whole product renders; a third rendered no differently. */
export type AttentionSeverity = 'blocking' | 'action'

/**
 * One attention row as the repository and the services exchange it.
 *
 * ── WHY TIMESTAMPS ARE ISO STRINGS HERE ────────────────────────────────────
 * The database owns `Date`; the contract, the source payloads and the age
 * comparisons all speak ISO strings. Converting once, in the repository, keeps
 * every rule above it free of a second clock representation.
 *
 * `userId` is null for the shared condition and set on a person's override row.
 */
export type AttentionRow = {
    readonly userId: string | null
    readonly conditionId: string
    readonly fingerprint: string
    readonly kind: AttentionItemKind
    readonly sourceType: AttentionItemSourceType
    readonly sourceId: string
    readonly projectId: string | null
    readonly serviceId: string | null
    readonly severity: AttentionSeverity
    readonly title: string
    readonly detail: string
    readonly href: string
    readonly ownerCapability: string
    readonly firstSeenAt: string
    readonly lastSeenAt: string
    readonly seenAt: string | null
    readonly snoozedUntil: string | null
    readonly dismissedAt: string | null
    readonly resolvedAt: string | null
}

/** What a sync or a consumer writes for the SHARED condition. */
export type AttentionSharedWrite = Omit<
    AttentionRow,
    'userId' | 'seenAt' | 'snoozedUntil' | 'dismissedAt'
>

/**
 * What a person's override row carries.
 *
 * The display columns are copied from the shared row on purpose: the row must
 * still render after the source has resolved and the shared row has closed.
 */
export type AttentionUserWrite = AttentionSharedWrite & {
    readonly userId: string
    readonly seenAt: string | null
    readonly snoozedUntil: string | null
    readonly dismissedAt: string | null
}

/** The state columns a quiet write may move; omitted keys are left alone. */
export type AttentionUserPatch = {
    readonly seenAt?: string | null
    readonly snoozedUntil?: string | null
    readonly dismissedAt?: string | null
}

/** One row ready for the contract, with the dashboard target resolved. */
export type AttentionQueueItem = InboxAttentionItem & {
    /** When this person dismissed it; carried so the screen can label history. */
    readonly dismissedAt: string | null
}

/**
 * One open access review as the inbox needs it: the campaign, its deadline and
 * how much work is left. The repository folds the per-grant rows into these
 * counts; the merge turns each into one attention row per campaign.
 */
export type AccessReviewSignal = {
    readonly campaignId: string
    readonly name: string
    readonly dueAt: string | null
    readonly pending: number
    readonly total: number
}

/** One failed delivery attempt, joined to the channel and incident it belongs to. */
export type FailedDeliveryRow = {
    readonly id: string
    readonly channelId: string
    readonly channelName: string | null
    readonly resourceKey: string | null
    readonly error: string | null
    readonly statusCode: number | null
    readonly createdAt: string
}

/** One broken destination: a channel and, when known, the service it failed for. */
export type DeliveryFailureSignal = {
    readonly channelId: string
    readonly channelName: string | null
    readonly resourceKey: string | null
    readonly serviceId: string | null
    readonly failures: number
    readonly lastFailedAt: string
    readonly lastError: string | null
}
