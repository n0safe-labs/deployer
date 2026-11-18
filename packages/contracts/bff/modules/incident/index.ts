import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * The INCIDENT read model (`35`).
 *
 * ── WHY THIS IS THE BFF'S AND NOT A SERVICE'S ───────────────────────────────
 * An incident is not a row: it is the join of a notification campaign
 * (`notification_incidents` + `notification_deliveries`), the deployments of the
 * affected service, the rollbacks between them, the audit trail's notes and one
 * recovery verdict. No service owns that join, and the one that tried (a second
 * status timeline) produced the contradiction `35` deletes.
 *
 * ── WHY `id` IS DERIVED, NOT STORED ─────────────────────────────────────────
 * `notification_incidents` keys a DELIVERY campaign per (channel, resource), so one
 * outage has one row per channel. The incident id is
 * `<resourceKey>@<openedAt epoch ms>`: it is stable while the generation exists,
 * groups those rows into one object, and survives a channel being added or removed.
 * Every mutation resolves the id back to the concrete row ids it read — the write
 * never re-derives which rows belong to it.
 *
 * ── WHY `tone` IS FOUR VALUES AND NOT A STATUS ──────────────────────────────
 * `35 §1`: colour carries exactly `blocking`, `action`, `recovered`, `muted`.
 * A status enum on the wire would let a client paint its own green; the tone is
 * the server's verdict about the entry, and `recovered` is only ever set from
 * observed evidence (replicas + URL), never from a deployment status.
 */

export const incidentStateSchema = z.enum(['open', 'resolved'])

/** Same two levels as the inbox: the platform is down, or something needs a human. */
export const incidentSeveritySchema = z.enum(['blocking', 'action'])

export const incidentToneSchema = z.enum([
    'blocking',
    'action',
    'recovered',
    'muted',
])

export const incidentTimelineKindSchema = z.enum([
    'alert',
    'deploy',
    'rollback',
    'note',
    'recovery',
])

/**
 * One entry of the incident strip. Every `at` is a SERVER timestamp: no entry is
 * inferred client-side, which is what makes the strip and the postmortem export
 * the same document.
 */
export const incidentTimelineEntrySchema = z.object({
    /** ISO 8601, server clock. */
    at: z.string(),
    kind: incidentTimelineKindSchema,
    title: z.string(),
    /** The fact behind the title (error text, note body, URL answer). Never a secret. */
    detail: z.string().nullable(),
    /** Where the operator acts on it; null when the entry has no destination. */
    href: z.string().nullable(),
    tone: incidentToneSchema,
    /** The run this entry is about, when it has one (`deployment` kind, a rollback side). */
    runId: z.string().optional(),
})

export type IncidentTimelineEntry = z.output<
    typeof incidentTimelineEntrySchema
>

/** The durable header: what, who is affected, since when, severity, state. */
export const incidentSchema = z.object({
    /** `<resourceKey>@<openedAt ms>` — see the module note. Opaque to the client. */
    id: z.string(),
    /** `<aggregateType>:<aggregateId>`, the key the notification campaign uses. */
    key: z.string(),
    resourceType: z.enum(['service', 'deployment', 'node', 'other']),
    resourceId: z.string().nullable(),
    serviceId: z.string().nullable(),
    projectId: z.string().nullable(),
    severity: incidentSeveritySchema,
    state: incidentStateSchema,
    /** The opening event's title with the resource label, e.g. "Deployment failed — api". */
    title: z.string(),
    openedAt: z.string(),
    closedAt: z.string().nullable(),
    /** The operator who acknowledged it, and when; null until someone does. */
    ownerId: z.string().nullable(),
    acknowledgedAt: z.string().nullable(),
    noteCount: z.number().int(),
    /** How many channels the campaign reached, and how many attempts it took in all. */
    channelCount: z.number().int(),
    notifyCount: z.number().int(),
})

export type Incident = z.output<typeof incidentSchema>

/** One delivery attempt, rendered verbatim (`35 §4.6`). The target stays masked. */
export const incidentDeliverySchema = z.object({
    id: z.string(),
    channelId: z.string(),
    channelName: z.string().nullable(),
    status: z.enum(['delivered', 'failed', 'suppressed']),
    statusCode: z.number().int().nullable(),
    error: z.string().nullable(),
    createdAt: z.string(),
})

/**
 * The recovery verdict (`35 §4.6`, C4). `verified` is true only when BOTH halves
 * are observed: at least one replica running and the recorded URL answering 2xx.
 * A deployment status is not evidence and never sets it.
 */
export const incidentVerificationSchema = z.object({
    checkedAt: z.string(),
    verified: z.boolean(),
    replicas: z.object({
        running: z.number().int(),
        total: z.number().int(),
    }),
    /** Null when the deployment recorded no health URL — a non-observation, not a pass. */
    url: z
        .object({
            url: z.string().nullable(),
            ok: z.boolean(),
            statusCode: z.number().int().nullable(),
            error: z.string().nullable(),
            /** True when the egress policy refused the address (SSRF guard). */
            refused: z.boolean(),
        })
        .nullable(),
    /** Why `verified` is false; empty when it is true. */
    reason: z.string(),
})

export type IncidentVerification = z.output<
    typeof incidentVerificationSchema
>

const sectionSchema = z.object({
    name: z.string(),
    ok: z.boolean(),
    reason: z.string().optional(),
})

const incidentOps = standard.zod(incidentSchema, 'incident')

export const incidentListOutputSchema = z.object({
    items: z.array(incidentSchema),
    meta: z.object({
        total: z.number().int(),
        limit: z.number().int(),
        offset: z.number().int(),
        hasMore: z.boolean(),
    }),
    /** Per-source outcome, so one dead leg degrades instead of emptying the list. */
    sections: z.array(sectionSchema),
    generatedAt: z.string(),
})

export const incidentDetailOutputSchema = z.object({
    incident: incidentSchema,
    timeline: z.array(incidentTimelineEntrySchema),
    deliveries: z.array(incidentDeliverySchema),
    /** The LAST recorded probe, for the strip's close block; live numbers come from `verify`. */
    verification: incidentVerificationSchema.nullable(),
    sections: z.array(sectionSchema),
    generatedAt: z.string(),
})

const incidentFilterSchema = z.object({
    state: incidentStateSchema.optional(),
    severity: incidentSeveritySchema.optional(),
    /** `<aggregateType>:<aggregateId>` — the resource, not a derived row id. */
    serviceId: z.uuid().optional(),
    /** Rows for older generations are history; the default is the last 30 days. */
    since: z.iso.datetime().optional(),
})

/**
 * The incident ledger, newest first.
 *
 * `serviceId` narrows to one service's incidents; a `deployment:<id>` key is
 * resolved to its service for the filter so the two spellings agree.
 */
export const bffIncidentListContract = incidentOps
    .list()
    .path('/incidents')
    .input((b) =>
        b.query(
            incidentFilterSchema.extend({
                limit: z.coerce
                    .number()
                    .int()
                    .positive()
                    .max(100)
                    .default(50),
                offset: z.coerce.number().int().nonnegative().default(0),
            })
        )
    )
    .output(incidentListOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** The strip: header, correlated timeline, delivery history and last verdict. */
export const bffIncidentGetContract = incidentOps
    .read({ idFieldName: 'incidentId', idSchema: z.string().min(1) })
    .input((b) =>
        b.params((p) =>
            p`/incidents/${p('incidentId', z.string().min(1).max(300))}`
        )
    )
    .output(incidentDetailOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const incidentAckOutputSchema = z.object({
    acknowledgedAt: z.string(),
    acknowledgedBy: z.string(),
})

/** "I am on it": one audit entry, idempotent (the latest one wins). */
export const bffIncidentAckContract = incidentOps
    .create()
    .input((b) =>
        b.params((p) =>
            p`/incidents/${p('incidentId', z.string().min(1).max(300))}/ack`
        )
    )
    .output(incidentAckOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const incidentNoteOutputSchema = z.object({
    id: z.number().int(),
    at: z.string(),
    actorId: z.string(),
})

/**
 * The sentence that survives the shift. Stored as an append-only audit row
 * (`incident-note`) with the actor and the server timestamp — the audit trail is
 * already the record of "who changed what, when", and a second notes table would
 * make the postmortem ask two stores the same question.
 */
export const bffIncidentNoteContract = incidentOps
    .create()
    .input((b) =>
        b
            .params((p) =>
                p`/incidents/${p('incidentId', z.string().min(1).max(300))}/note`
            )
            .body(z.object({ body: z.string().trim().min(1).max(4000) }))
    )
    .output(incidentNoteOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const incidentCloseOutputSchema = z.object({
    state: z.literal('resolved'),
    closedAt: z.string(),
})

/**
 * Close the incident: resolves its notification campaign rows (which is what stops
 * the paging) and records `incident-close`. Closing an already-closed generation is
 * a no-op that reports the existing close time — never a second write.
 */
export const bffIncidentCloseContract = incidentOps
    .create()
    .input((b) =>
        b
            .params((p) =>
                p`/incidents/${p('incidentId', z.string().min(1).max(300))}/close`
            )
            .body(z.object({ reason: z.string().trim().max(500).optional() }))
    )
    .output(incidentCloseOutputSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * Recovery check, server-side (`35 §4.6`): count the service's running replicas and
 * re-probe the recorded health URL through the egress policy. Never a client fetch,
 * and no green badge without both.
 */
export const bffIncidentVerifyContract = incidentOps
    .create()
    .input((b) =>
        b.params((p) =>
            p`/incidents/${p('incidentId', z.string().min(1).max(300))}/verify`
        )
    )
    .output(incidentVerificationSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const bffIncidentContract = oc
    .meta(openapi({ tags: ['BFF / Incidents'], prefix: '/bff' }))
    .router({
        list: bffIncidentListContract,
        get: bffIncidentGetContract,
        ack: bffIncidentAckContract,
        note: bffIncidentNoteContract,
        close: bffIncidentCloseContract,
        verify: bffIncidentVerifyContract,
    })

export type BffIncidentContract = typeof bffIncidentContract

/** The shapes the BFF's incident service returns; derived from the schemas it sends. */
export type IncidentListView = z.output<typeof incidentListOutputSchema>
export type IncidentDetailView = z.output<typeof incidentDetailOutputSchema>
export type IncidentAckOutput = z.output<typeof incidentAckOutputSchema>
export type IncidentNoteOutput = z.output<typeof incidentNoteOutputSchema>
export type IncidentCloseOutput = z.output<typeof incidentCloseOutputSchema>
