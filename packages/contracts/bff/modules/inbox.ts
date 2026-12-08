import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

import { attentionItemSchema } from './attention'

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
])
export type InboxSource = z.output<typeof inboxSourceSchema>

export const inboxItemSchema = attentionItemSchema.extend({
    /** A dashboard route where the operator acts on it (`/fleet`, `/inbox?approval=<id>`). */
    to: z.string(),
    /** The approval request behind an `approval` row, so the row can open its decision sheet. */
    approvalId: z.string().nullable(),
    /** False for a blocking row: it stays until it is fixed. */
    quietable: z.boolean(),
})
export type InboxItem = z.output<typeof inboxItemSchema>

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

export const inboxIncidentDetailSourceSchema = z.enum([
    'resource',
    'deployments',
    'audit',
    'rollbacks',
    'deliveries',
    'replicas',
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

export const inboxContract = oc.router({
    list: inboxListContract,
    markSeen: inboxMarkSeenContract,
    snooze: inboxSnoozeContract,
    dismiss: inboxDismissContract,
    approvalList: inboxApprovalListContract,
    approvalDecide: inboxApprovalDecideContract,
    incidentList: inboxIncidentListContract,
    incidentGet: inboxIncidentGetContract,
    incidentAck: inboxIncidentAckContract,
    incidentNote: inboxIncidentNoteContract,
    incidentClose: inboxIncidentCloseContract,
    incidentVerify: inboxIncidentVerifyContract,
})
