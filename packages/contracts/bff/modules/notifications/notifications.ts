import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * Per-person notification control — Settings → Notifications.
 *
 * The screen edits the CALLER's preference row, not a platform-wide setting: quiet
 * hours and digests are personal. Shared delivery channels stay where they are
 * (`integrations.channels`); this contract only adds the routing the person owns.
 *
 * ── WHY THE EVENT CATALOGUE TRAVELS WITH THE READ ───────────────────────────
 * The server owns which events exist and which ones a producer actually emits. The
 * screen renders switches from this list instead of restating the registry, and an
 * empty subscription list keeps the API's "every notifiable event" meaning.
 *
 * Every exported symbol is prefixed `notification…`: the BFF barrel re-exports every
 * module with `export *`.
 */

export const notificationDigestCadenceSchema = z.enum([
    'immediate',
    'hourly',
    'daily',
])
export type NotificationDigestCadence = z.output<
    typeof notificationDigestCadenceSchema
>

export const notificationMinSeveritySchema = z.enum([
    'critical',
    'warning',
    'info',
])
export type NotificationMinSeverity = z.output<
    typeof notificationMinSeveritySchema
>

export const notificationPreferenceEventSchema = z.object({
    type: z.string(),
    severity: z.enum(['critical', 'warning', 'info', 'resolved']),
    /** `live` events have a producer today; `planned` ones are vocabulary only. */
    producer: z.enum(['live', 'planned']),
    /** Whether the switch may offer this event. */
    switchable: z.boolean(),
})
export type NotificationPreferenceEvent = z.output<
    typeof notificationPreferenceEventSchema
>

export const notificationPreferenceSchema = z.object({
    /** Master switch for this person's personal routing. */
    enabled: z.boolean(),
    /** Send the person's own email copy. */
    emailEnabled: z.boolean(),
    /** Empty means every notifiable event type. */
    eventTypes: z.array(z.string()),
    minSeverity: notificationMinSeveritySchema.nullable(),
    quietHours: z.object({
        enabled: z.boolean(),
        /** Local `HH:mm`, inclusive. */
        start: z.string(),
        /** Local `HH:mm`, exclusive. */
        end: z.string(),
        /** IANA zone, e.g. `Europe/Paris`. */
        timezone: z.string(),
        /** Critical and recovery messages break quiet hours when true. */
        allowCritical: z.boolean(),
    }),
    digest: z.object({
        cadence: notificationDigestCadenceSchema,
        /** Local hour (0–23) a daily digest is due. */
        hour: z.number().int().min(0).max(23),
    }),
    updatedAt: z.string().nullable(),
})
export type NotificationPreference = z.output<
    typeof notificationPreferenceSchema
>

export const notificationPreferencesViewSchema = z.object({
    preference: notificationPreferenceSchema,
    /** The address personal email is delivered to. */
    email: z.string().nullable(),
    events: z.array(notificationPreferenceEventSchema),
    /** A real fact from the transport configuration, never a claim of reachability. */
    smtpConfigured: z.boolean(),
    generatedAt: z.string(),
})
export type NotificationPreferencesView = z.output<
    typeof notificationPreferencesViewSchema
>

const clock = z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use a local HH:mm time')

export const notificationPreferenceUpdateSchema = z.object({
    enabled: z.boolean().optional(),
    emailEnabled: z.boolean().optional(),
    eventTypes: z.array(z.string().min(1)).max(100).optional(),
    minSeverity: notificationMinSeveritySchema.nullable().optional(),
    quietHours: z
        .object({
            enabled: z.boolean(),
            start: clock,
            end: clock,
            timezone: z.string().trim().min(1).max(100),
            allowCritical: z.boolean(),
        })
        .optional(),
    digest: z
        .object({
            cadence: notificationDigestCadenceSchema,
            hour: z.number().int().min(0).max(23),
        })
        .optional(),
})
export type NotificationPreferenceUpdate = z.output<
    typeof notificationPreferenceUpdateSchema
>

const viewOps = standard.zod(
    notificationPreferencesViewSchema,
    'notificationPreferencesView'
)
const updateOps = standard.zod(
    notificationPreferenceSchema,
    'notificationPreferenceUpdate'
)

export const notificationPreferencesGetContract = viewOps
    .read()
    .path('/notifications/preferences')
    .input(z.object({}))
    .output(notificationPreferencesViewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const notificationPreferencesUpdateContract = updateOps
    .create()
    .path('/notifications/preferences')
    .input((b) => b.body(notificationPreferenceUpdateSchema))
    .output(notificationPreferenceSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

// ─── Routing rules, acknowledgements and route digests ──────────────────────
//
// A route is the operator's "this scope, these events, these severities → these
// channels" row. The server projects it into the ONE alert-rule layer, so the
// existing dispatcher sends; the BFF only opens an acknowledgement deadline and
// queues a digest when the route asks for one. Readiness is part of every read:
// a channel with no credentials is a typed `not_configured`, never "sent".

export const notificationRouteScopeSchema = z.enum([
    'platform',
    'project',
    'service',
    'environment',
])
export type NotificationRouteScope = z.output<
    typeof notificationRouteScopeSchema
>

export const notificationRouteSeveritySchema = z.enum([
    'critical',
    'warning',
    'info',
    'resolved',
])
export type NotificationRouteSeverity = z.output<
    typeof notificationRouteSeveritySchema
>

export const notificationRouteAckStateSchema = z.enum([
    'pending',
    'acknowledged',
    'cancelled',
])
export type NotificationRouteAckState = z.output<
    typeof notificationRouteAckStateSchema
>

export const notificationRouteDigestStatusSchema = z.enum([
    'pending',
    'flushed',
    'failed',
    'not_configured',
    'suppressed',
])
export type NotificationRouteDigestStatus = z.output<
    typeof notificationRouteDigestStatusSchema
>

/**
 * What one selected channel can honestly promise.
 *
 * `configured: false` means the adapter was never called and must not be: the
 * missing list is the operator's next action. `status` repeats it as a word so a
 * screen never has to infer it from a boolean.
 */
export const notificationRouteChannelReadinessSchema = z.object({
    channelId: z.string(),
    /** `unknown` when the stored channel no longer exists. */
    kind: z.string(),
    configured: z.boolean(),
    status: z.enum(['ready', 'not_configured']),
    missing: z.array(z.string()),
    reason: z.string().nullable(),
})
export type NotificationRouteChannelReadiness = z.output<
    typeof notificationRouteChannelReadinessSchema
>

/** One step of the escalation policy the route pages through. */
export const notificationRouteEscalationStepSchema = z.object({
    position: z.number().int().nonnegative(),
    afterMinutes: z.number().int().nonnegative(),
    channelIds: z.array(z.string()),
    userIds: z.array(z.string()),
})
export type NotificationRouteEscalationStep = z.output<
    typeof notificationRouteEscalationStepSchema
>

export const notificationRouteEscalationSchema = z.object({
    policyId: z.string(),
    name: z.string(),
    enabled: z.boolean(),
    repeatCount: z.number().int().nonnegative(),
    repeatAfterMinutes: z.number().int().nonnegative(),
    steps: z.array(notificationRouteEscalationStepSchema),
})
export type NotificationRouteEscalation = z.output<
    typeof notificationRouteEscalationSchema
>

export const notificationRouteSchema = z.object({
    id: z.string(),
    name: z.string(),
    description: z.string().nullable(),
    enabled: z.boolean(),
    scope: notificationRouteScopeSchema,
    projectId: z.string().nullable(),
    serviceId: z.string().nullable(),
    environmentId: z.string().nullable(),
    eventTypes: z.array(z.string()),
    /**
     * The stored contiguous floor: `[critical]`, `[warning, critical]` or
     * `[info, warning, critical]`, optionally plus `resolved` (recovery-only).
     * The projected alert rule uses the lowest real level, because
     * `alert_rules.severity` is a floor.
     */
    severities: z.array(notificationRouteSeveritySchema),
    channelIds: z.array(z.string()),
    /** One entry per selected channel, including one that no longer exists. */
    channels: z.array(notificationRouteChannelReadinessSchema),
    cooldownSeconds: z.number().int().nonnegative(),
    escalationPolicyId: z.string().nullable(),
    /** Null when the route names no policy, or the named policy was deleted. */
    escalation: notificationRouteEscalationSchema.nullable(),
    /**
     * Facts the screen should show beside the route. Today: the projected rule
     * bindings are written, but the identity escalation worker does not read
     * `alert_rule_escalation_bindings` yet.
     */
    notes: z.array(z.string()),
    acknowledgeWithinMinutes: z.number().int().nonnegative(),
    digestWindowMinutes: z.number().int().nonnegative(),
    createdBy: z.string().nullable(),
    createdAt: z.string(),
    updatedAt: z.string(),
})
export type NotificationRoute = z.output<typeof notificationRouteSchema>

export const notificationRouteEscalationPolicyOptionSchema = z.object({
    id: z.string(),
    name: z.string(),
    enabled: z.boolean(),
    isDefault: z.boolean(),
})
export type NotificationRouteEscalationPolicyOption = z.output<
    typeof notificationRouteEscalationPolicyOptionSchema
>

export const notificationRouteEventOptionSchema = z.object({
    type: z.string(),
    severity: z.string(),
    producer: z.enum(['live', 'planned']),
})
export type NotificationRouteEventOption = z.output<
    typeof notificationRouteEventOptionSchema
>

export const notificationRoutesViewSchema = z.object({
    routes: z.array(notificationRouteSchema),
    /** Policies a route may escalate through. Channels come from the channel list. */
    escalationPolicies: z.array(notificationRouteEscalationPolicyOptionSchema),
    /** The fixed event vocabulary, for the event multi-select. */
    events: z.array(notificationRouteEventOptionSchema),
    generatedAt: z.string(),
})
export type NotificationRoutesView = z.output<
    typeof notificationRoutesViewSchema
>

const routeLists = {
    eventTypes: z.array(z.string().trim().min(1).max(200)).min(1).max(50),
    /** One contiguous floor, optionally plus `resolved`; the service enforces it. */
    severities: z.array(notificationRouteSeveritySchema).min(1).max(4),
    channelIds: z.array(z.uuid()).min(1).max(100),
}

const routeScopeRefinement = (
    value: {
        scope: NotificationRouteScope
        projectId: string | null
        serviceId: string | null
        environmentId: string | null
    },
    context: z.RefinementCtx
): void => {
    const check = (active: boolean, message: string, path: string): void => {
        if (!active) context.addIssue({ code: 'custom', message, path: [path] })
    }
    check(
        value.scope === 'project'
            ? value.projectId !== null
            : value.projectId === null,
        'a project route needs a project; other scopes must not name one',
        'projectId'
    )
    check(
        value.scope === 'service'
            ? value.serviceId !== null
            : value.serviceId === null,
        'a service route needs a service; other scopes must not name one',
        'serviceId'
    )
    check(
        value.scope === 'environment'
            ? value.environmentId !== null
            : value.environmentId === null,
        'an environment route needs an environment; other scopes must not name one',
        'environmentId'
    )
}

const uniqueListRefinement = (
    value: {
        eventTypes?: readonly string[] | undefined
        severities?: readonly string[] | undefined
        channelIds?: readonly string[] | undefined
    },
    context: z.RefinementCtx
): void => {
    for (const key of ['eventTypes', 'severities', 'channelIds'] as const) {
        const list = value[key]
        if (list === undefined) continue
        if (new Set(list).size !== list.length)
            context.addIssue({
                code: 'custom',
                message: 'each entry may appear only once',
                path: [key],
            })
    }
}

export const notificationRouteCreateSchema = z
    .object({
        name: z.string().trim().min(1).max(120),
        description: z.string().trim().max(500).nullable().default(null),
        enabled: z.boolean().default(true),
        scope: notificationRouteScopeSchema,
        projectId: z.uuid().nullable().default(null),
        serviceId: z.uuid().nullable().default(null),
        environmentId: z.uuid().nullable().default(null),
        ...routeLists,
        cooldownSeconds: z
            .number()
            .int()
            .min(0)
            .max(7 * 24 * 60 * 60)
            .default(900),
        escalationPolicyId: z.uuid().nullable().default(null),
        acknowledgeWithinMinutes: z
            .number()
            .int()
            .min(0)
            .max(7 * 24 * 60)
            .default(0),
        digestWindowMinutes: z
            .number()
            .int()
            .min(0)
            .max(7 * 24 * 60)
            .default(0),
    })
    .superRefine(uniqueListRefinement)
    .superRefine(routeScopeRefinement)
export type NotificationRouteCreate = z.output<
    typeof notificationRouteCreateSchema
>

/**
 * A partial edit. The scope ids are optional here; the service validates the
 * MERGED row against `routeScopeRefinement`, so a project route edited into a
 * service route cannot keep both targets.
 */
export const notificationRouteUpdateSchema = z
    .object({
        name: z.string().trim().min(1).max(120).optional(),
        description: z.string().trim().max(500).nullable().optional(),
        enabled: z.boolean().optional(),
        scope: notificationRouteScopeSchema.optional(),
        projectId: z.uuid().nullable().optional(),
        serviceId: z.uuid().nullable().optional(),
        environmentId: z.uuid().nullable().optional(),
        eventTypes: routeLists.eventTypes.optional(),
        severities: routeLists.severities.optional(),
        channelIds: routeLists.channelIds.optional(),
        cooldownSeconds: z
            .number()
            .int()
            .min(0)
            .max(7 * 24 * 60 * 60)
            .optional(),
        escalationPolicyId: z.uuid().nullable().optional(),
        acknowledgeWithinMinutes: z
            .number()
            .int()
            .min(0)
            .max(7 * 24 * 60)
            .optional(),
        digestWindowMinutes: z
            .number()
            .int()
            .min(0)
            .max(7 * 24 * 60)
            .optional(),
    })
    .superRefine(uniqueListRefinement)
export type NotificationRouteUpdate = z.output<
    typeof notificationRouteUpdateSchema
>

export const notificationRouteDeleteResultSchema = z.object({
    deleted: z.literal(true),
})
export type NotificationRouteDeleteResult = z.output<
    typeof notificationRouteDeleteResultSchema
>

// ─── Acknowledgements ───────────────────────────────────────────────────────

export const notificationRouteAckSchema = z.object({
    id: z.string(),
    routeId: z.string(),
    routeName: z.string().nullable(),
    eventId: z.string(),
    resourceKey: z.string(),
    escalationPolicyId: z.string().nullable(),
    escalationPolicyName: z.string().nullable(),
    dueAt: z.string(),
    acknowledgedAt: z.string().nullable(),
    acknowledgedBy: z.string().nullable(),
    state: notificationRouteAckStateSchema,
    /** Computed from `dueAt` at read time; never a stored flag. */
    overdue: z.boolean(),
    /** Whole minutes late; null when not overdue. */
    overdueByMinutes: z.number().int().nonnegative().nullable(),
})
export type NotificationRouteAck = z.output<typeof notificationRouteAckSchema>

export const notificationRouteAcksViewSchema = z.object({
    acks: z.array(notificationRouteAckSchema),
    pendingCount: z.number().int().nonnegative(),
    overdueCount: z.number().int().nonnegative(),
    generatedAt: z.string(),
})
export type NotificationRouteAcksView = z.output<
    typeof notificationRouteAcksViewSchema
>

// ─── Route digests ──────────────────────────────────────────────────────────

export const notificationRouteDigestSchema = z.object({
    id: z.string(),
    routeId: z.string(),
    routeName: z.string().nullable(),
    eventId: z.string(),
    deliveryEventId: z.string(),
    eventType: z.string(),
    severity: notificationRouteSeveritySchema,
    title: z.string(),
    body: z.string(),
    resourceKey: z.string(),
    projectId: z.string().nullable(),
    link: z.string().nullable(),
    channelIds: z.array(z.string()),
    channels: z.array(notificationRouteChannelReadinessSchema),
    occurredAt: z.string(),
    dueAt: z.string(),
    status: notificationRouteDigestStatusSchema,
    attempts: z.number().int().nonnegative(),
    lastError: z.string().nullable(),
    deliveredAt: z.string().nullable(),
    /** Whether the digest may be flushed now. */
    due: z.boolean(),
    /** Owner holding the in-flight claim lease, when claimed by a flush or tick. */
    claimOwner: z.string().nullable(),
    claimExpiresAt: z.string().nullable(),
})
export type NotificationRouteDigest = z.output<
    typeof notificationRouteDigestSchema
>

/** Counts from the last successful background flush tick. */
export const notificationRouteDigestFlushCountsSchema = z.object({
    claimed: z.number().int().nonnegative(),
    flushed: z.number().int().nonnegative(),
    failed: z.number().int().nonnegative(),
    notConfigured: z.number().int().nonnegative(),
    suppressed: z.number().int().nonnegative(),
})
export type NotificationRouteDigestFlushCounts = z.output<
    typeof notificationRouteDigestFlushCountsSchema
>

/**
 * The route digest flusher's persisted heartbeat, as the digests screen reads it.
 *
 * `running` is true only while a tick's heartbeat lease is unexpired; a stale
 * lease is not success. `lastSuccessAt` is the only freshness proof;
 * `lastFinishedAt` records the last tick whatever its outcome. A failed tick
 * keeps the previous successful counts and clears nothing.
 */
export const notificationRouteDigestFlusherStatusSchema = z.object({
    running: z.boolean(),
    leaseOwner: z.string().nullable(),
    leaseExpiresAt: z.string().nullable(),
    intervalSeconds: z.number().int().positive(),
    lastStartedAt: z.string().nullable(),
    lastFinishedAt: z.string().nullable(),
    lastSuccessAt: z.string().nullable(),
    lastError: z.string().nullable(),
    /** Retryable, due digests at read time (from the digest table). */
    dueCount: z.number().int().nonnegative(),
    /** Retryable digests at read time (same set as `digests`). */
    pendingCount: z.number().int().nonnegative(),
    counts: notificationRouteDigestFlushCountsSchema,
    generatedAt: z.string(),
})
export type NotificationRouteDigestFlusherStatus = z.output<
    typeof notificationRouteDigestFlusherStatusSchema
>

export const notificationRouteDigestsViewSchema = z.object({
    /** Retryable digests waiting to be flushed; terminal rows move to `recentDigests`. */
    digests: z.array(notificationRouteDigestSchema),
    pendingCount: z.number().int().nonnegative(),
    dueCount: z.number().int().nonnegative(),
    /** Latest digests regardless of status, so the screen can show sent/suppressed rows too. */
    recentDigests: z.array(notificationRouteDigestSchema),
    /** Persisted background flusher health and backlog counts. */
    flusher: notificationRouteDigestFlusherStatusSchema,
    generatedAt: z.string(),
})
export type NotificationRouteDigestsView = z.output<
    typeof notificationRouteDigestsViewSchema
>

/**
 * What one channel did. `not_configured` is a typed answer: the adapter was
 * never called because the channel lacks credentials.
 */
export const notificationRouteDigestChannelResultSchema = z.object({
    channelId: z.string(),
    outcome: z.enum(['delivered', 'failed', 'not_configured']),
    statusCode: z.number().int().nullable(),
    reason: z.string().nullable(),
    attempts: z.number().int().nonnegative(),
})
export type NotificationRouteDigestChannelResult = z.output<
    typeof notificationRouteDigestChannelResultSchema
>

export const notificationRouteDigestFlushEntrySchema = z.object({
    digestId: z.string(),
    routeId: z.string(),
    eventId: z.string(),
    deliveryEventId: z.string(),
    /** The row's state after this flush. */
    status: notificationRouteDigestStatusSchema,
    channels: z.array(notificationRouteDigestChannelResultSchema),
})
export type NotificationRouteDigestFlushEntry = z.output<
    typeof notificationRouteDigestFlushEntrySchema
>

export const notificationRouteDigestFlushResultSchema = z.object({
    results: z.array(notificationRouteDigestFlushEntrySchema),
    flushedCount: z.number().int().nonnegative(),
    failedCount: z.number().int().nonnegative(),
    notConfiguredCount: z.number().int().nonnegative(),
    suppressedCount: z.number().int().nonnegative(),
    generatedAt: z.string(),
})
export type NotificationRouteDigestFlushResult = z.output<
    typeof notificationRouteDigestFlushResultSchema
>

const routesViewOps = standard.zod(
    notificationRoutesViewSchema,
    'notificationRoutesView'
)
const routeCreateOps = standard.zod(
    notificationRouteSchema,
    'notificationRouteCreate'
)
const routeUpdateOps = standard.zod(
    notificationRouteSchema,
    'notificationRouteUpdate'
)
const routeDeleteOps = standard.zod(
    notificationRouteDeleteResultSchema,
    'notificationRouteDelete'
)
const acksViewOps = standard.zod(
    notificationRouteAcksViewSchema,
    'notificationRouteAcksView'
)
const ackOps = standard.zod(notificationRouteAckSchema, 'notificationRouteAck')
const digestsViewOps = standard.zod(
    notificationRouteDigestsViewSchema,
    'notificationRouteDigestsView'
)
const digestFlushOps = standard.zod(
    notificationRouteDigestFlushResultSchema,
    'notificationRouteDigestFlush'
)

export const notificationRoutesGetContract = routesViewOps
    .read()
    .path('/notifications/routes')
    .input(z.object({}))
    .output(notificationRoutesViewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const notificationRouteCreateContract = routeCreateOps
    .create()
    .path('/notifications/routes')
    .input((b) => b.body(notificationRouteCreateSchema))
    .output(notificationRouteSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const notificationRouteUpdateContract = routeUpdateOps
    .patch()
    .path('/notifications/routes/{id}')
    .input((b) =>
        b.params(z.object({ id: z.uuid() })).body(notificationRouteUpdateSchema)
    )
    .output(notificationRouteSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const notificationRouteDeleteContract = routeDeleteOps
    .delete()
    .path('/notifications/routes/{id}')
    // An explicit empty body keeps the client input `{ params }` (an undeclared
    // part makes the generated input require a body that does not exist).
    .input((b) =>
        b.params(z.object({ id: z.uuid() })).body(z.object({}).optional())
    )
    .output(notificationRouteDeleteResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const notificationAcksGetContract = acksViewOps
    .read()
    .path('/notifications/acks')
    .input(z.object({}))
    .output(notificationRouteAcksViewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const notificationAckAcknowledgeContract = ackOps
    .create()
    .path('/notifications/acks/{id}/acknowledge')
    // `body` is declared empty on purpose: a POST with only a path parameter must
    // still present `{ params }` to the client, not "params plus a missing body".
    .input((b) =>
        b.params(z.object({ id: z.uuid() })).body(z.object({}).optional())
    )
    .output(notificationRouteAckSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const notificationDigestsGetContract = digestsViewOps
    .read()
    .path('/notifications/digests')
    .input(z.object({}))
    .output(notificationRouteDigestsViewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const notificationDigestsFlushContract = digestFlushOps
    .create()
    .path('/notifications/digests/flush')
    .input((b) =>
        b.body(
            z.object({
                /** Null flushes every route; a route id narrows to one. */
                routeId: z.uuid().nullable().default(null),
            })
        )
    )
    .output(notificationRouteDigestFlushResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const notificationsContract = oc.router({
    preferences: notificationPreferencesGetContract,
    updatePreferences: notificationPreferencesUpdateContract,
    routes: notificationRoutesGetContract,
    routeCreate: notificationRouteCreateContract,
    routeUpdate: notificationRouteUpdateContract,
    routeDelete: notificationRouteDeleteContract,
    acks: notificationAcksGetContract,
    acknowledge: notificationAckAcknowledgeContract,
    digests: notificationDigestsGetContract,
    digestFlush: notificationDigestsFlushContract,
})

export type NotificationsContract = typeof notificationsContract
