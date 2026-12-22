import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

import { attentionItemSchema, attentionSeveritySchema } from './attention'

/**
 * Inbox — the operations inbox, the incident ledger and approval decisions.
 *
 * Three things a person works through when something needs them:
 *   - the inbox: every open condition the platform derived (approvals, capacity requests,
 *     failed deployments, silent nodes, edge and mesh faults), with the caller's own
 *     seen / snoozed / dismissed state applied;
 *   - incidents: an outage as ONE object (alert, runs, rollbacks, notes, recovery);
 *   - approvals: the pending requests a second person may approve or deny.
 *
 * Every symbol is prefixed `inbox…` (or is a procedure named for its job): `index.ts` re-exports
 * every module with `export *`.
 *
 * ── WHY `notChecked` ON EVERY READ ──────────────────────────────────────────
 * Each composed source can fail alone. The failed source is NAMED and its block is left empty,
 * so a screen can say "not checked" instead of drawing a healthy-looking nothing.
 *
 * ── WHY `quietable` IS A FACT THE SERVER SENDS ──────────────────────────────
 * A blocking row cannot be snoozed or dismissed (the server refuses). The row says so, so the
 * screen hides the control with a reason instead of offering it and then being refused.
 */

// ── The inbox ───────────────────────────────────────────────────────────────

export const inboxFilterSchema = z.enum(['open', 'snoozed', 'dismissed'])
export type InboxFilter = z.output<typeof inboxFilterSchema>

/** The sources the inbox derives its rows from. A failed one means rows may be missing. */
export const inboxSourceSchema = z.enum([
    'approvals',
    'admissions',
    'services',
    'deployments',
    'nodes',
    'ingress',
    'incidents',
    'access_reviews',
    'deliveries',
    'attention',
])
export type InboxSource = z.output<typeof inboxSourceSchema>

/**
 * The attention row's kinds.
 *
 * ── WHY THE UNION IS EXTENDED HERE, NOT IN `attention.ts` ───────────────────
 * `attentionKindSchema` is the Board's six-source vocabulary: it is what a
 * `needs you` panel can render. The inbox additionally persists incidents,
 * access reviews, failed deliveries and service-down events, and the Board has
 * no business parsing those. Keeping the wider set beside the inbox procedures
 * means the Board's type stays exactly as wide as what it receives, while the
 * inbox can add a family without editing a schema the Board owns.
 */
export const inboxAttentionKindSchema = z.enum([
    'approval',
    'admission',
    'deployment',
    'node',
    'edge',
    'mesh',
    'incident',
    'access_review',
    'delivery_failure',
    'service',
    'watch',
])
export type InboxAttentionKind = z.output<typeof inboxAttentionKindSchema>

/**
 * Which read produced a row. A filter uses this, not `kind`, because the edge
 * and mesh faults both belong to the `ingress` read and a service-down row comes
 * from the event outbox rather than any fan-out leg.
 */
export const inboxAttentionSourceSchema = z.enum([
    'approvals',
    'admissions',
    'services',
    'deployments',
    'nodes',
    'ingress',
    'incidents',
    'access_reviews',
    'deliveries',
    'events',
    'attention',
])
export type InboxAttentionSource = z.output<typeof inboxAttentionSourceSchema>

export const inboxItemSchema = attentionItemSchema.extend({
    /** The wider inbox vocabulary; see `inboxAttentionKindSchema`. */
    kind: inboxAttentionKindSchema,
    /** A dashboard route where the operator acts on it (`/fleet`, `/inbox?approval=<id>`). */
    to: z.string(),
    /** The approval request behind an `approval` row, so the row can open its decision sheet. */
    approvalId: z.string().nullable(),
    /** False for a blocking row: it stays until it is fixed. */
    quietable: z.boolean(),
})
export type InboxItem = z.output<typeof inboxItemSchema>

/**
 * One v2 attention row.
 *
 * ── WHY `href` AND `to` BOTH EXIST ──────────────────────────────────────────
 * `href` is the source's own link, stored with the condition so a resolved source
 * still has a target. `to` is the dashboard route the row actually opens; the BFF
 * translates the old app's paths once, so a page that moves is one edit here.
 *
 * ── WHY `lastSeenAt` AND `resolvedAt` ARE ADDITIVE ──────────────────────────
 * `createdAt`/`firstSeenAt` answer "how old", `lastSeenAt` answers "when did a
 * source last confirm it" — a condition that has not been observed for hours is a
 * different fact from one confirmed a second ago. A closed source still resolves
 * the shared row, and the dismissed view keeps the target it was dismissed with.
 */
export const inboxAttentionItemSchema = inboxItemSchema.extend({
    /** Which read produced it: the filterable family, not the presentation kind. */
    source: inboxAttentionSourceSchema,
    /** The same instant as `createdAt`, named for the table's column. */
    firstSeenAt: z.string(),
    /** Last time a reader or the outbox consumer still saw the condition. */
    lastSeenAt: z.string(),
    /** Set when the source stopped reporting it; null while it is open. */
    resolvedAt: z.string().nullable(),
    /** The operator assigned to this row; null when unassigned. `owner.capability` is untouched. */
    ownerUserId: z.string().nullable(),
    /** Display name for `ownerUserId`; null when identity cannot answer. */
    ownerName: z.string().nullable(),
    /** Who snoozed this row for the caller; null when not snoozed by anyone. */
    snoozedByUserId: z.string().nullable(),
    /** Display name for `snoozedByUserId`; null when identity cannot answer. */
    snoozedByName: z.string().nullable(),
    /** Why the row was snoozed, verbatim; null when not snoozed with a reason. */
    snoozeReason: z.string().nullable(),
})

/** Assignment filter for the queue: every row, only the caller's, or unassigned. */
export const inboxAttentionOwnerSchema = z.enum(['all', 'mine', 'unassigned'])
export type InboxAttentionOwner = z.output<typeof inboxAttentionOwnerSchema>
export type InboxAttentionItem = z.output<typeof inboxAttentionItemSchema>

/**
 * Why one source is missing from a read. `reason` is the server's own sentence, so the screen
 * can say what happened without inferring it from a status code.
 */
export const inboxNotCheckedDetailSchema = z.object({
    source: inboxSourceSchema,
    reason: z.string(),
    /** Time the read took, in milliseconds. Absent when the source was never reached. */
    latencyMs: z.number().optional(),
    /** True when the read was cut off by its budget, not answered by the source. */
    timedOut: z.boolean().optional(),
})
export type InboxNotCheckedDetail = z.output<typeof inboxNotCheckedDetailSchema>

export const inboxListSchema = z.object({
    items: z.array(inboxItemSchema),
    /** Sources that did not answer: rows from them may be missing, which is not the same as none. */
    notChecked: z.array(inboxSourceSchema),
    /** Per-source detail for `notChecked`: the missing source, why, and whether it timed out. */
    notCheckedDetails: z.array(inboxNotCheckedDetailSchema).optional(),
    generatedAt: z.string(),
})
export type InboxList = z.output<typeof inboxListSchema>

const inboxOps = standard.zod(inboxListSchema, 'inbox')

export const inboxListContract = inboxOps
    .list()
    .path('/inbox')
    .input((b) =>
        b.query(z.object({ state: inboxFilterSchema.default('open') }))
    )
    .output(inboxListSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * One page of the persisted queue.
 *
 * State, kind, source and severity are all optional filters; the server applies
 * them before paginating, so the counts in `meta` describe the filtered set. The
 * dashboard's queue fetches one wide page because its search is local; another
 * client can page.
 */
export const inboxAttentionListSchema = z.object({
    items: z.array(inboxAttentionItemSchema),
    meta: z.object({
        total: z.number().int(),
        limit: z.number().int(),
        offset: z.number().int(),
        hasMore: z.boolean(),
    }),
    /** Sources that did not answer: rows from them may be missing, which is not none. */
    notChecked: z.array(inboxSourceSchema),
    generatedAt: z.string(),
})
export type InboxAttentionList = z.output<typeof inboxAttentionListSchema>

const inboxAttentionOps = standard.zod(
    inboxAttentionListSchema,
    'inboxAttention'
)

export const inboxAttentionListContract = inboxAttentionOps
    .list()
    .path('/inbox/attention')
    .input((b) =>
        b.query(
            z.object({
                state: inboxFilterSchema.default('open'),
                kind: inboxAttentionKindSchema.optional(),
                source: inboxAttentionSourceSchema.optional(),
                severity: attentionSeveritySchema.optional(),
                owner: inboxAttentionOwnerSchema.default('all'),
                limit: z.coerce.number().int().positive().max(100).default(50),
                offset: z.coerce.number().int().nonnegative().default(0),
            })
        )
    )
    .output(inboxAttentionListSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * The header bell.
 *
 * ── WHY THE COUNT IS A PROCEDURE, NOT DERIVED FROM THE LIST ─────────────────
 * The shell asks this on every screen, and a list-shaped answer would make it
 * fetch every row the bell only needs to count. The counts carry the same
 * "open" definition as the queue (dismissed and actively snoozed rows are not
 * work waiting for anyone) and `notChecked` names a source that did not answer,
 * so an unreachable source never renders as zero work.
 */
export const inboxBellSchema = z.object({
    /** Open rows whose evidence this person has not marked seen. */
    unseen: z.number().int().nonnegative(),
    blocking: z.number().int().nonnegative(),
    action: z.number().int().nonnegative(),
    /** Visibility counts per kind, so a screen can order the bell's summary. */
    byKind: z.record(z.string(), z.number().int().nonnegative()),
    generatedAt: z.string(),
    notChecked: z.array(inboxSourceSchema),
})
export type InboxBell = z.output<typeof inboxBellSchema>

const inboxBellOps = standard.zod(inboxBellSchema, 'inboxBell')

export const inboxBellContract = inboxBellOps
    .list()
    .path('/inbox/bell')
    // A required (empty) query keeps the procedure's initial context an object,
    // not `undefined`: `accessSelf` is typed against the input object, and an
    // optional input makes the dependency middleware's type unassignable.
    .input((b) => b.query(z.object({})))
    .output(inboxBellSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const inboxSeenSchema = z.object({ seenAt: z.string() })

const inboxSeenOps = standard.zod(inboxSeenSchema, 'inboxSeen')

/** Mark everything in the queue as seen: one watermark for the caller. */
export const inboxMarkSeenContract = inboxSeenOps
    .create()
    .path('/inbox/seen')
    .input((b) => b.body(z.object({})))
    .output(inboxSeenSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const inboxAckSchema = z.object({ ok: z.boolean() })

const inboxSnoozeOps = standard.zod(inboxAckSchema, 'inboxSnooze')

/** Quiet one non-blocking row until `until` (the server caps it at one day). */
export const inboxSnoozeContract = inboxSnoozeOps
    .create()
    .path('/inbox/snooze')
    .input((b) =>
        b.body(
            z.object({
                fingerprint: z.string().min(1),
                until: z.iso.datetime(),
            })
        )
    )
    .output(inboxAckSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const inboxDismissOps = standard.zod(inboxAckSchema, 'inboxDismiss')

/** Dismiss one non-blocking row until its evidence changes. */
export const inboxDismissContract = inboxDismissOps
    .create()
    .path('/inbox/dismiss')
    .input((b) => b.body(z.object({ fingerprint: z.string().min(1) })))
    .output(inboxAckSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const inboxRestoreOps = standard.zod(inboxAckSchema, 'inboxRestore')

/**
 * Undo a snooze or a dismissal: the row goes back to the open list now.
 *
 * Restoring is its own write because the state store has no "remove" edge otherwise;
 * a caller cannot spell it with `snooze` (that would still leave a dismissed entry).
 */
export const inboxRestoreContract = inboxRestoreOps
    .create()
    .path('/inbox/restore')
    .input((b) => b.body(z.object({ fingerprint: z.string().min(1) })))
    .output(inboxAckSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const inboxAttentionAssignSchema = z.object({
    fingerprint: z.string(),
    ownerUserId: z.string().nullable(),
    ownerName: z.string().nullable(),
})
export type InboxAttentionAssign = z.output<typeof inboxAttentionAssignSchema>

const inboxAttentionAssignOps = standard.zod(
    inboxAttentionAssignSchema,
    'inboxAttentionAssign'
)

/**
 * Assign a queue row to an operator (or unassign with `userId: null`).
 * Any authenticated operator may assign a shared row; a personal row only
 * its owner may assign — the server refuses `attention_row_not_found`
 * otherwise, and an assignee id that is not a visible user is a validation
 * refusal, never an invented name.
 */
export const inboxAttentionAssignContract = inboxAttentionAssignOps
    .create()
    .path('/inbox/attention/assign')
    .input((b) =>
        b.body(
            z.object({
                fingerprint: z.string().min(1),
                userId: z.string().min(1).nullable(),
            })
        )
    )
    .output(inboxAttentionAssignSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const inboxAttentionSnoozeSchema = z.object({
    ok: z.literal(true),
    until: z.string(),
})
export type InboxAttentionSnooze = z.output<typeof inboxAttentionSnoozeSchema>

const inboxAttentionSnoozeOps = standard.zod(
    inboxAttentionSnoozeSchema,
    'inboxAttentionSnooze'
)

/**
 * Snooze a row with who-and-why. The server is the clock: a past `until` is
 * refused and a far `until` is clamped to one day. This is the owned path;
 * the legacy reason-less `snooze` above is unchanged.
 */
export const inboxAttentionSnoozeContract = inboxAttentionSnoozeOps
    .create()
    .path('/inbox/attention/snooze')
    .input((b) =>
        b.body(
            z.object({
                fingerprint: z.string().min(1),
                until: z.iso.datetime(),
                reason: z.string().trim().min(3).max(280),
            })
        )
    )
    .output(inboxAttentionSnoozeSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

// ── Approvals ───────────────────────────────────────────────────────────────

export const inboxApprovalSchema = z.object({
    id: z.string(),
    /** The capability the requester wants to use, e.g. `deployment:trigger`. */
    permission: z.string(),
    requesterName: z.string().nullable(),
    /** True when the caller filed it: nobody approves their own request. */
    isOwn: z.boolean(),
    reason: z.string(),
    /** What the request is about (`serviceId`, `environment`…), as the requester stated it. */
    scope: z.record(z.string(), z.unknown()),
    actionHash: z.string(),
    /** Concrete high-risk action binding; absent/null for legacy permission-only requests. */
    actionType: z.string().nullable().optional(),
    actionId: z.string().nullable().optional(),
    resourceHash: z.string().nullable().optional(),
    /** Lifecycle status and derived expiry/consumption facts for status display. */
    status: z
        .enum(['pending', 'approved', 'denied', 'expired', 'consumed'])
        .optional(),
    expired: z.boolean().optional(),
    consumedAt: z.string().nullable().optional(),
    /** Dashboard link that opens this request's decision sheet. */
    to: z.string().optional(),
    approvals: z.number().int(),
    requiredApprovals: z.number().int(),
    createdAt: z.string(),
    expiresAt: z.string(),
})
export type InboxApproval = z.output<typeof inboxApprovalSchema>

export const inboxApprovalListSchema = z.object({
    items: z.array(inboxApprovalSchema),
    notChecked: z.array(z.enum(['approvals'])),
    generatedAt: z.string(),
})
export type InboxApprovalList = z.output<typeof inboxApprovalListSchema>

const inboxApprovalOps = standard.zod(inboxApprovalListSchema, 'inboxApproval')

/** The pending approval requests, with the caller's own marked. */
export const inboxApprovalListContract = inboxApprovalOps
    .list()
    .path('/inbox/approvals')
    .input(z.object({}).optional())
    .output(inboxApprovalListSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const inboxApprovalDecisionSchema = z.object({
    id: z.string(),
    status: z.enum(['pending', 'approved', 'denied', 'expired', 'consumed']),
    actionType: z.string().nullable().optional(),
    actionId: z.string().nullable().optional(),
    resourceHash: z.string().nullable().optional(),
    expired: z.boolean().optional(),
    expiresAt: z.string().optional(),
    consumedAt: z.string().nullable().optional(),
    to: z.string().optional(),
    approvals: z.number().int(),
    requiredApprovals: z.number().int(),
})
export type InboxApprovalDecision = z.output<typeof inboxApprovalDecisionSchema>

const inboxDecisionOps = standard.zod(
    inboxApprovalDecisionSchema,
    'inboxApprovalDecision'
)

/**
 * Approve or deny one request. Identity decides: the caller needs `approval:approve` and a
 * fresh proof of presence, and cannot decide their own request.
 */
export const inboxApprovalDecideContract = inboxDecisionOps
    .create()
    .path('/inbox/approvals/{id}/decide')
    .input((b) =>
        b.params(z.object({ id: z.uuid() })).body(
            z.object({
                decision: z.enum(['approve', 'deny']),
                reason: z.string().min(1).max(500).optional(),
            })
        )
    )
    .output(inboxApprovalDecisionSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

// ── Action-bound approval routes used by MCP and other automation clients ───

export const inboxApprovalActionInputSchema = z.object({
    actionType: z.string().trim().min(1).max(128),
    actionId: z.string().trim().min(1).max(512),
    resourceHash: z.string().trim().min(1).max(256),
    permission: z.string().min(3).optional(),
    scope: z.record(z.string(), z.unknown()).optional(),
    reason: z.string().trim().min(5).max(2000),
    ttlSec: z.coerce.number().int().min(60).max(86_400).optional(),
    requiredApprovals: z.coerce.number().int().min(1).max(3).optional(),
})
export type InboxApprovalActionInput = z.output<
    typeof inboxApprovalActionInputSchema
>

export const inboxApprovalActionSchema = z.object({
    id: z.string(),
    permission: z.string(),
    requesterId: z.string(),
    requesterName: z.string().nullable(),
    via: z.string().nullable(),
    scope: z.record(z.string(), z.unknown()),
    actionHash: z.string(),
    actionType: z.string().nullable(),
    actionId: z.string().nullable(),
    resourceHash: z.string().nullable(),
    reason: z.string(),
    requiredApprovals: z.number().int(),
    status: z.enum(['pending', 'approved', 'denied', 'expired', 'consumed']),
    ttlSec: z.number().int(),
    expiresAt: z.string(),
    consumedAt: z.string().nullable(),
    createdAt: z.string(),
    approvals: z.number().int(),
})
export type InboxApprovalAction = z.output<typeof inboxApprovalActionSchema>

const inboxApprovalActionOps = standard.zod(
    inboxApprovalActionSchema,
    'inboxApprovalAction'
)

/** Create a pending action-bound approval request for the signed-in caller. */
export const inboxApprovalRequestActionContract = inboxApprovalActionOps
    .create()
    .path('/approvals/action')
    .input((b) => b.body(inboxApprovalActionInputSchema))
    .output(inboxApprovalActionSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const inboxApprovalRequireActionInputSchema = z.object({
    actionType: z.string().trim().min(1).max(128),
    actionId: z.string().trim().min(1).max(512),
    resourceHash: z.string().trim().min(1).max(256),
    actionHash: z.string().min(16).optional(),
    permission: z.string().min(3).optional(),
})
export type InboxApprovalRequireActionInput = z.output<
    typeof inboxApprovalRequireActionInputSchema
>

export const inboxApprovalRequireActionSchema = z.object({
    allowed: z.literal(true),
})
export type InboxApprovalRequireAction = z.output<
    typeof inboxApprovalRequireActionSchema
>

const inboxRequireActionOps = standard.zod(
    inboxApprovalRequireActionSchema,
    'inboxApprovalRequireAction'
)

/** Consume an approved, unexpired, action-bound approval for the signed-in caller. */
export const inboxApprovalRequireActionContract = inboxRequireActionOps
    .create()
    .path('/approvals/require-action')
    .input((b) => b.body(inboxApprovalRequireActionInputSchema))
    .output(inboxApprovalRequireActionSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

// ── Incidents ───────────────────────────────────────────────────────────────

export const inboxIncidentStateSchema = z.enum(['open', 'resolved'])
export const inboxIncidentSeveritySchema = z.enum(['blocking', 'action'])

/** The server's verdict about an entry. `recovered` is only ever set from observed evidence. */
export const inboxIncidentToneSchema = z.enum([
    'blocking',
    'action',
    'recovered',
    'muted',
])

export const inboxIncidentTimelineKindSchema = z.enum([
    'alert',
    'deploy',
    'rollback',
    'note',
    'recovery',
    'close',
])

/** One entry of the incident's history. Every `at` is a server timestamp. */
export const inboxIncidentTimelineEntrySchema = z.object({
    at: z.string(),
    kind: inboxIncidentTimelineKindSchema,
    title: z.string(),
    /** The fact behind the title (error text, note body, URL answer). Never a secret. */
    detail: z.string().nullable(),
    /** A dashboard route where the operator acts on it; null when the entry has none. */
    to: z.string().nullable(),
    tone: inboxIncidentToneSchema,
    runId: z.string().optional(),
})
export type InboxIncidentTimelineEntry = z.output<
    typeof inboxIncidentTimelineEntrySchema
>

export const inboxIncidentSchema = z.object({
    /** `<resourceKey>@<openedAt ms>`; opaque to the client. */
    id: z.string(),
    key: z.string(),
    resourceType: z.enum(['service', 'deployment', 'node', 'other']),
    resourceId: z.string().nullable(),
    serviceId: z.string().nullable(),
    severity: inboxIncidentSeveritySchema,
    state: inboxIncidentStateSchema,
    title: z.string(),
    openedAt: z.string(),
    closedAt: z.string().nullable(),
    /** Who acknowledged it and when; null until someone does (unknown when `audit` is not checked). */
    ownerId: z.string().nullable(),
    acknowledgedAt: z.string().nullable(),
    /** Null when the notes could not be read. */
    noteCount: z.number().int().nullable(),
    channelCount: z.number().int(),
    notifyCount: z.number().int(),
})
export type InboxIncident = z.output<typeof inboxIncidentSchema>

export const inboxIncidentListSourceSchema = z.enum(['deployments', 'audit'])

export const inboxIncidentListSchema = z.object({
    items: z.array(inboxIncidentSchema),
    meta: z.object({
        total: z.number().int(),
        limit: z.number().int(),
        offset: z.number().int(),
        hasMore: z.boolean(),
    }),
    /**
     * True when the store stopped at its row cap, so older campaigns may be missing.
     * Optional so a read from an older server is still parseable; absent means the
     * server did not report a cap.
     */
    truncated: z.boolean().optional(),
    notChecked: z.array(inboxIncidentListSourceSchema),
    generatedAt: z.string(),
})
export type InboxIncidentList = z.output<typeof inboxIncidentListSchema>

const inboxIncidentOps = standard.zod(inboxIncidentSchema, 'inboxIncident')

export const inboxIncidentListContract = inboxIncidentOps
    .list()
    .path('/inbox/incidents')
    .input((b) =>
        b.query(
            z.object({
                state: inboxIncidentStateSchema.optional(),
                severity: inboxIncidentSeveritySchema.optional(),
                serviceId: z.uuid().optional(),
                /** Older generations are history; the default window is the last 30 days. */
                since: z.iso.datetime().optional(),
                /**
                 * The order the server sorts the filtered set by, before it slices the page:
                 * `openedAt` is the ledger's own order, `severity` is blocking before action,
                 * `state` is open before resolved.
                 */
                sortBy: z
                    .enum(['openedAt', 'severity', 'state'])
                    .default('openedAt'),
                /** Flips the primary key only; ties keep a stable order so pages do not shuffle. */
                sortDirection: z.enum(['asc', 'desc']).default('desc'),
                limit: z.coerce.number().int().positive().max(100).default(50),
                offset: z.coerce.number().int().nonnegative().default(0),
            })
        )
    )
    .output(inboxIncidentListSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const inboxIncidentDeliverySchema = z.object({
    id: z.string(),
    channelId: z.string(),
    channelName: z.string().nullable(),
    status: z.enum(['delivered', 'failed', 'suppressed']),
    statusCode: z.number().int().nullable(),
    error: z.string().nullable(),
    createdAt: z.string(),
})

/**
 * The recovery verdict. `verified` is true only when BOTH halves are observed: every replica
 * running and the recorded URL answering 2xx. A deployment status is not evidence.
 */
export const inboxIncidentVerificationSchema = z.object({
    checkedAt: z.string(),
    verified: z.boolean(),
    /** Null when the replicas could not be counted: unknown, not zero. */
    replicas: z
        .object({ running: z.number().int(), total: z.number().int() })
        .nullable(),
    /** Null when there was no URL to probe: a non-observation, not a pass. */
    url: z
        .object({
            url: z.string().nullable(),
            ok: z.boolean(),
            statusCode: z.number().int().nullable(),
            error: z.string().nullable(),
            /** True when the network policy refused the address. */
            refused: z.boolean(),
        })
        .nullable(),
    /** Why `verified` is false; empty when it is true. */
    reason: z.string(),
})
export type InboxIncidentVerification = z.output<
    typeof inboxIncidentVerificationSchema
>

// ── Postmortems ─────────────────────────────────────────────────────────────

/**
 * The postmortem lifecycle. The server enforces the order; the screen only offers
 * the transition the stored status allows.
 *
 * draft → in_review → approved → published. An update may move draft ↔ in_review
 * (writing and sending back for changes); approval requires a summary and a root
 * cause, and publishing is the last write.
 */
export const inboxPostmortemStatusSchema = z.enum([
    'draft',
    'in_review',
    'approved',
    'published',
])
export type InboxPostmortemStatus = z.output<typeof inboxPostmortemStatusSchema>

export const inboxPostmortemActionPrioritySchema = z.enum([
    'low',
    'medium',
    'high',
    'urgent',
])
export type InboxPostmortemActionPriority = z.output<
    typeof inboxPostmortemActionPrioritySchema
>

export const inboxPostmortemActionStatusSchema = z.enum([
    'open',
    'in_progress',
    'done',
    'cancelled',
])
export type InboxPostmortemActionStatus = z.output<
    typeof inboxPostmortemActionStatusSchema
>

/** One pinned fact in the document's own timeline (the live timeline stays on the incident). */
export const inboxPostmortemTimelineEntrySchema = z.object({
    at: z.iso.datetime(),
    label: z.string().trim().min(1).max(500),
})
export type InboxPostmortemTimelineEntry = z.output<
    typeof inboxPostmortemTimelineEntrySchema
>

/** One follow-up the postmortem commits to. */
export const inboxPostmortemActionSchema = z.object({
    id: z.uuid(),
    position: z.number().int(),
    title: z.string(),
    description: z.string().nullable(),
    /** A Better Auth user id, when the owner is an account. */
    ownerUserId: z.string().nullable(),
    /** The display owner when it is not an account (team, external contact). */
    ownerLabel: z.string().nullable(),
    priority: inboxPostmortemActionPrioritySchema,
    status: inboxPostmortemActionStatusSchema,
    dueAt: z.string().nullable(),
    /** Set when `status` is `done`; cleared when it is reopened. */
    completedAt: z.string().nullable(),
    createdBy: z.string().nullable(),
    createdAt: z.string(),
    updatedAt: z.string(),
})
export type InboxPostmortemAction = z.output<typeof inboxPostmortemActionSchema>

/**
 * The link the incident detail carries, so the page can show whether a document
 * exists without a second round trip. The document itself is one `get` away.
 */
export const inboxIncidentPostmortemSummarySchema = z.object({
    status: inboxPostmortemStatusSchema,
    title: z.string(),
    actionCount: z.number().int().nonnegative(),
    openActionCount: z.number().int().nonnegative(),
    approvedAt: z.string().nullable(),
    publishedAt: z.string().nullable(),
    updatedAt: z.string(),
})
export type InboxIncidentPostmortemSummary = z.output<
    typeof inboxIncidentPostmortemSummarySchema
>

/** The document. `summary`/`rootCause` are empty strings until written, never invented text. */
export const inboxPostmortemSchema = z.object({
    id: z.uuid(),
    /** The public incident id this document belongs to. */
    incidentId: z.string(),
    resourceKey: z.string(),
    status: inboxPostmortemStatusSchema,
    title: z.string(),
    summary: z.string(),
    rootCause: z.string(),
    impact: z.string(),
    detection: z.string(),
    contributingFactors: z.array(z.string()),
    lessons: z.array(z.string()),
    timeline: z.array(inboxPostmortemTimelineEntrySchema),
    createdBy: z.string().nullable(),
    updatedBy: z.string().nullable(),
    approvedBy: z.string().nullable(),
    approvedAt: z.string().nullable(),
    publishedAt: z.string().nullable(),
    /** The version a write must name; a stale write is refused. */
    rowVersion: z.number().int().positive(),
    createdAt: z.string(),
    updatedAt: z.string(),
    actions: z.array(inboxPostmortemActionSchema),
})
export type InboxPostmortem = z.output<typeof inboxPostmortemSchema>

export const inboxPostmortemCreateInputSchema = z.object({
    /** Defaults to the incident's title when omitted. */
    title: z.string().trim().min(1).max(200).optional(),
    summary: z.string().max(20_000).optional(),
    rootCause: z.string().max(20_000).optional(),
    impact: z.string().max(10_000).optional(),
    detection: z.string().max(10_000).optional(),
    contributingFactors: z
        .array(z.string().trim().min(1).max(500))
        .max(50)
        .optional(),
    lessons: z.array(z.string().trim().min(1).max(500)).max(50).optional(),
    timeline: z.array(inboxPostmortemTimelineEntrySchema).max(200).optional(),
})
export type InboxPostmortemCreateInput = z.output<
    typeof inboxPostmortemCreateInputSchema
>

/**
 * A partial document write. `status` only moves within draft/in_review: approval and
 * publication are their own procedures, so no client can skip the approval gate.
 */
export const inboxPostmortemUpdateInputSchema = z.object({
    title: z.string().trim().min(1).max(200).optional(),
    summary: z.string().max(20_000).optional(),
    rootCause: z.string().max(20_000).optional(),
    impact: z.string().max(10_000).optional(),
    detection: z.string().max(10_000).optional(),
    contributingFactors: z
        .array(z.string().trim().min(1).max(500))
        .max(50)
        .optional(),
    lessons: z.array(z.string().trim().min(1).max(500)).max(50).optional(),
    timeline: z.array(inboxPostmortemTimelineEntrySchema).max(200).optional(),
    status: z.enum(['draft', 'in_review']).optional(),
    /** The version the caller read; omitting it means "overwrite whatever is stored". */
    expectedRowVersion: z.number().int().positive().optional(),
})
export type InboxPostmortemUpdateInput = z.output<
    typeof inboxPostmortemUpdateInputSchema
>

export const inboxPostmortemActionCreateInputSchema = z.object({
    title: z.string().trim().min(1).max(200),
    description: z.string().max(4000).optional(),
    ownerUserId: z.string().min(1).max(200).nullable().optional(),
    ownerLabel: z.string().trim().min(1).max(200).nullable().optional(),
    priority: inboxPostmortemActionPrioritySchema.optional(),
    dueAt: z.iso.datetime().nullable().optional(),
    position: z.number().int().min(0).max(10_000).optional(),
})
export type InboxPostmortemActionCreateInput = z.output<
    typeof inboxPostmortemActionCreateInputSchema
>

export const inboxPostmortemActionUpdateInputSchema = z.object({
    title: z.string().trim().min(1).max(200).optional(),
    description: z.string().max(4000).optional(),
    ownerUserId: z.string().min(1).max(200).nullable().optional(),
    ownerLabel: z.string().trim().min(1).max(200).nullable().optional(),
    priority: inboxPostmortemActionPrioritySchema.optional(),
    status: inboxPostmortemActionStatusSchema.optional(),
    dueAt: z.iso.datetime().nullable().optional(),
    position: z.number().int().min(0).max(10_000).optional(),
})
export type InboxPostmortemActionUpdateInput = z.output<
    typeof inboxPostmortemActionUpdateInputSchema
>

export const inboxPostmortemDeletedSchema = z.object({ deleted: z.boolean() })

export const inboxIncidentDetailSourceSchema = z.enum([
    'resource',
    'deployments',
    'audit',
    'rollbacks',
    'deliveries',
    'replicas',
    'postmortem',
])
export type InboxIncidentDetailSource = z.output<
    typeof inboxIncidentDetailSourceSchema
>

export const inboxIncidentDetailSchema = z.object({
    incident: inboxIncidentSchema,
    timeline: z.array(inboxIncidentTimelineEntrySchema),
    deliveries: z.array(inboxIncidentDeliverySchema),
    /** The LAST recorded probe; null when none was recorded. Read-only: a read never sends traffic. */
    verification: inboxIncidentVerificationSchema.nullable(),
    /** Whether a postmortem exists and its state; null when none was created. */
    postmortem: inboxIncidentPostmortemSummarySchema.nullable(),
    notChecked: z.array(inboxIncidentDetailSourceSchema),
    generatedAt: z.string(),
})
export type InboxIncidentDetail = z.output<typeof inboxIncidentDetailSchema>

/** The strip: header, correlated timeline, delivery history and last verdict. */
export const inboxIncidentGetContract = inboxIncidentOps
    .read({ idFieldName: 'incidentId', idSchema: z.string().min(1) })
    .input((b) =>
        b.params(
            (p) =>
                p`/inbox/incidents/${p('incidentId', z.string().min(1).max(300))}`
        )
    )
    .output(inboxIncidentDetailSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const inboxIncidentAckSchema = z.object({
    acknowledgedAt: z.string(),
    acknowledgedBy: z.string(),
})

const inboxIncidentAckOps = standard.zod(
    inboxIncidentAckSchema,
    'inboxIncidentAck'
)

/** "I am on it": one audit entry; the latest acknowledgement wins. */
export const inboxIncidentAckContract = inboxIncidentAckOps
    .create()
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/inbox/incidents/${p('incidentId', z.string().min(1).max(300))}/ack`
            )
            .body(z.object({}).optional())
    )
    .output(inboxIncidentAckSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const inboxIncidentNoteSchema = z.object({
    id: z.number().int(),
    at: z.string(),
    actorId: z.string(),
})

const inboxIncidentNoteOps = standard.zod(
    inboxIncidentNoteSchema,
    'inboxIncidentNote'
)

/** A note that survives the shift: an append-only audit row with the actor and the server time. */
export const inboxIncidentNoteContract = inboxIncidentNoteOps
    .create()
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/inbox/incidents/${p('incidentId', z.string().min(1).max(300))}/note`
            )
            .body(z.object({ body: z.string().trim().min(1).max(4000) }))
    )
    .output(inboxIncidentNoteSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const inboxIncidentCloseSchema = z.object({
    state: z.literal('resolved'),
    closedAt: z.string(),
})

const inboxIncidentCloseOps = standard.zod(
    inboxIncidentCloseSchema,
    'inboxIncidentClose'
)

/** Close the incident: resolves its notification rows (which stops the paging). Closing twice is a no-op. */
export const inboxIncidentCloseContract = inboxIncidentCloseOps
    .create()
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/inbox/incidents/${p('incidentId', z.string().min(1).max(300))}/close`
            )
            .body(z.object({ reason: z.string().trim().max(500).optional() }))
    )
    .output(inboxIncidentCloseSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const inboxIncidentVerifyOps = standard.zod(
    inboxIncidentVerificationSchema,
    'inboxIncidentVerification'
)

/** Recovery check, server-side: count the running replicas and re-probe the recorded URL. */
export const inboxIncidentVerifyContract = inboxIncidentVerifyOps
    .create()
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/inbox/incidents/${p('incidentId', z.string().min(1).max(300))}/verify`
            )
            .body(z.object({}).optional())
    )
    .output(inboxIncidentVerificationSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

// ── Postmortem procedures ───────────────────────────────────────────────────

const inboxPostmortemOps = standard.zod(
    inboxPostmortemSchema,
    'inboxPostmortem'
)
const inboxPostmortemCreateOps = standard.zod(
    inboxPostmortemSchema,
    'inboxPostmortemCreate'
)
const inboxPostmortemUpdateOps = standard.zod(
    inboxPostmortemSchema,
    'inboxPostmortemUpdate'
)
const inboxPostmortemActionCreateOps = standard.zod(
    inboxPostmortemActionSchema,
    'inboxPostmortemActionCreate'
)
const inboxPostmortemActionUpdateOps = standard.zod(
    inboxPostmortemActionSchema,
    'inboxPostmortemActionUpdate'
)
const inboxPostmortemActionDeleteOps = standard.zod(
    inboxPostmortemDeletedSchema,
    'inboxPostmortemActionDelete'
)

/**
 * The incident's postmortem, or `null` when none exists.
 *
 * A missing document is a fact the page acts on ("Create postmortem"), so it is not
 * a 404; an incident id the ledger does not back is still refused.
 */
export const inboxPostmortemGetContract = inboxPostmortemOps
    .read({ idFieldName: 'incidentId', idSchema: z.string().min(1) })
    .input((b) =>
        b.params(
            (p) =>
                p`/inbox/incidents/${p('incidentId', z.string().min(1).max(300))}/postmortem`
        )
    )
    .output(inboxPostmortemSchema.nullable())
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Open a draft. The incident must exist; its resource key is stored with the document. */
export const inboxPostmortemCreateContract = inboxPostmortemCreateOps
    .create()
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/inbox/incidents/${p('incidentId', z.string().min(1).max(300))}/postmortem`
            )
            .body(inboxPostmortemCreateInputSchema)
    )
    .output(inboxPostmortemSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Edit the document. Refused once it is approved; approve/publish are their own calls. */
export const inboxPostmortemUpdateContract = inboxPostmortemUpdateOps
    .patch({ idFieldName: 'incidentId' })
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/inbox/incidents/${p('incidentId', z.string().min(1).max(300))}/postmortem`
            )
            .body(inboxPostmortemUpdateInputSchema)
    )
    .output(inboxPostmortemSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Approve from `in_review`, only with a summary and a root cause. */
export const inboxPostmortemApproveContract = inboxPostmortemOps
    .create()
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/inbox/incidents/${p('incidentId', z.string().min(1).max(300))}/postmortem/approve`
            )
            .body(z.object({}).optional())
    )
    .output(inboxPostmortemSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Publish from `approved`. Publishing is the last write to the document. */
export const inboxPostmortemPublishContract = inboxPostmortemOps
    .create()
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/inbox/incidents/${p('incidentId', z.string().min(1).max(300))}/postmortem/publish`
            )
            .body(z.object({}).optional())
    )
    .output(inboxPostmortemSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Add a follow-up. Editable until the document is published. */
export const inboxPostmortemActionCreateContract =
    inboxPostmortemActionCreateOps
        .create()
        .input((b) =>
            b
                .params(
                    (p) =>
                        p`/inbox/incidents/${p('incidentId', z.string().min(1).max(300))}/postmortem/actions`
                )
                .body(inboxPostmortemActionCreateInputSchema)
        )
        .output(inboxPostmortemActionSchema)
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

/** Edit one follow-up; completing sets `completedAt`, reopening clears it. */
export const inboxPostmortemActionUpdateContract =
    inboxPostmortemActionUpdateOps
        .patch({ idFieldName: 'actionId' })
        .input((b) =>
            b
                .params(
                    (p) =>
                        p`/inbox/incidents/${p('incidentId', z.string().min(1).max(300))}/postmortem/actions/${p('actionId', z.uuid())}`
                )
                .body(inboxPostmortemActionUpdateInputSchema)
        )
        .output(inboxPostmortemActionSchema)
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

/** Remove one follow-up. Refused once the document is published. */
export const inboxPostmortemActionDeleteContract =
    inboxPostmortemActionDeleteOps
        .delete({ idFieldName: 'actionId' })
        .input((b) =>
            b.params(
                (p) =>
                    p`/inbox/incidents/${p('incidentId', z.string().min(1).max(300))}/postmortem/actions/${p('actionId', z.uuid())}`
            )
        )
        .output(inboxPostmortemDeletedSchema)
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

export const inboxContract = oc.router({
    list: inboxListContract,
    attentionList: inboxAttentionListContract,
    bell: inboxBellContract,
    markSeen: inboxMarkSeenContract,
    snooze: inboxSnoozeContract,
    dismiss: inboxDismissContract,
    restore: inboxRestoreContract,
    attentionAssign: inboxAttentionAssignContract,
    attentionSnooze: inboxAttentionSnoozeContract,
    approvalList: inboxApprovalListContract,
    approvalDecide: inboxApprovalDecideContract,
    approvalRequestAction: inboxApprovalRequestActionContract,
    approvalRequireAction: inboxApprovalRequireActionContract,
    incidentList: inboxIncidentListContract,
    incidentGet: inboxIncidentGetContract,
    incidentAck: inboxIncidentAckContract,
    incidentNote: inboxIncidentNoteContract,
    incidentClose: inboxIncidentCloseContract,
    incidentVerify: inboxIncidentVerifyContract,
    incidentPostmortemGet: inboxPostmortemGetContract,
    incidentPostmortemCreate: inboxPostmortemCreateContract,
    incidentPostmortemUpdate: inboxPostmortemUpdateContract,
    incidentPostmortemApprove: inboxPostmortemApproveContract,
    incidentPostmortemPublish: inboxPostmortemPublishContract,
    incidentPostmortemActionCreate: inboxPostmortemActionCreateContract,
    incidentPostmortemActionUpdate: inboxPostmortemActionUpdateContract,
    incidentPostmortemActionDelete: inboxPostmortemActionDeleteContract,
})
