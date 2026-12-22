import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * Heartbeat / dead-man monitors.
 *
 * A monitor is a tenant-scoped row with an expected ping interval and a grace
 * window. The public ping route (`POST`/`GET /monitors/heartbeat/:token`) is a
 * plain Nest controller outside this contract because the ping token is the
 * credential and there is no session. The management surface below is the
 * authenticated operator view: the one-time ping secret is returned only by
 * `create` and `rotateToken`; list/get/history/timeline never carry it.
 *
 * Every exported symbol is prefixed `heartbeatMonitor…` (except the router
 * `monitorsContract`) so the BFF barrel can re-export the module without
 * colliding with another module's symbols.
 */

export const heartbeatMonitorStateSchema = z.enum([
    'unknown',
    'healthy',
    'late',
    'down',
])
export type HeartbeatMonitorState = z.output<typeof heartbeatMonitorStateSchema>

export const heartbeatMonitorStatusSchema = z.enum([
    'active',
    'paused',
    'revoked',
])
export type HeartbeatMonitorStatus = z.output<
    typeof heartbeatMonitorStatusSchema
>

export const heartbeatMonitorEventKindSchema = z.enum([
    'ping',
    'late',
    'down',
    'recovered',
    'paused',
    'resumed',
    'created',
    'updated',
    'deleted',
    'revoked',
])
export type HeartbeatMonitorEventKind = z.output<
    typeof heartbeatMonitorEventKindSchema
>

export const HEARTBEAT_MONITOR_INTERVAL_SECONDS_MIN = 1
export const HEARTBEAT_MONITOR_INTERVAL_SECONDS_MAX = 86_400
export const HEARTBEAT_MONITOR_GRACE_SECONDS_MIN = 0
export const HEARTBEAT_MONITOR_GRACE_SECONDS_MAX = 86_400

/** One stored monitor as a list/get/action screen reads it. Never a token. */
export const heartbeatMonitorSchema = z.object({
    id: z.uuid(),
    projectId: z.uuid().nullable(),
    serviceId: z.uuid().nullable(),
    name: z.string(),
    description: z.string(),
    expectedIntervalSeconds: z.number().int(),
    graceSeconds: z.number().int(),
    state: heartbeatMonitorStateSchema,
    status: heartbeatMonitorStatusSchema,
    pausedAt: z.iso.datetime().nullable(),
    revokedAt: z.iso.datetime().nullable(),
    lastPingAt: z.iso.datetime().nullable(),
    lastStateChangedAt: z.iso.datetime().nullable(),
    createdBy: z.string().nullable(),
    updatedBy: z.string().nullable(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
})
export type HeartbeatMonitor = z.output<typeof heartbeatMonitorSchema>

export const heartbeatMonitorListSchema = z.object({
    items: z.array(heartbeatMonitorSchema),
    generatedAt: z.iso.datetime(),
})
export type HeartbeatMonitorList = z.output<typeof heartbeatMonitorListSchema>

export const heartbeatMonitorCreateSchema = z.object({
    name: z.string().trim().min(1).max(200),
    description: z.string().max(4000).default(''),
    projectId: z.uuid().nullable().default(null),
    serviceId: z.uuid().nullable().default(null),
    expectedIntervalSeconds: z
        .number()
        .int()
        .min(HEARTBEAT_MONITOR_INTERVAL_SECONDS_MIN)
        .max(HEARTBEAT_MONITOR_INTERVAL_SECONDS_MAX),
    graceSeconds: z
        .number()
        .int()
        .min(HEARTBEAT_MONITOR_GRACE_SECONDS_MIN)
        .max(HEARTBEAT_MONITOR_GRACE_SECONDS_MAX)
        .default(0),
})
export type HeartbeatMonitorCreate = z.output<
    typeof heartbeatMonitorCreateSchema
>

export const heartbeatMonitorUpdateSchema = z.object({
    name: z.string().trim().min(1).max(200).optional(),
    description: z.string().max(4000).optional(),
    projectId: z.uuid().nullable().optional(),
    serviceId: z.uuid().nullable().optional(),
    expectedIntervalSeconds: z
        .number()
        .int()
        .min(HEARTBEAT_MONITOR_INTERVAL_SECONDS_MIN)
        .max(HEARTBEAT_MONITOR_INTERVAL_SECONDS_MAX)
        .optional(),
    graceSeconds: z
        .number()
        .int()
        .min(HEARTBEAT_MONITOR_GRACE_SECONDS_MIN)
        .max(HEARTBEAT_MONITOR_GRACE_SECONDS_MAX)
        .optional(),
})
export type HeartbeatMonitorUpdate = z.output<
    typeof heartbeatMonitorUpdateSchema
>

/**
 * The one-time ping credential returned by create/rotate. The UI must show it
 * once and never expect list/get to reproduce it.
 */
export const heartbeatMonitorPingSecretSchema = z.object({
    pingToken: z.string().min(16).max(128),
    /** Relative ping path; prefix the API origin when displaying a curl URL. */
    pingUrl: z.string().regex(/^\/monitors\/heartbeat\/[A-Za-z0-9_-]{16,128}$/),
    tokenShownOnce: z.literal(true),
})
export type HeartbeatMonitorPingSecret = z.output<
    typeof heartbeatMonitorPingSecretSchema
>

export const heartbeatMonitorCreatedSchema = z.object({
    monitor: heartbeatMonitorSchema,
    ping: heartbeatMonitorPingSecretSchema,
})
export type HeartbeatMonitorCreated = z.output<
    typeof heartbeatMonitorCreatedSchema
>

export const heartbeatMonitorRotatedSchema = z.object({
    monitor: heartbeatMonitorSchema,
    ping: heartbeatMonitorPingSecretSchema,
})
export type HeartbeatMonitorRotated = z.output<
    typeof heartbeatMonitorRotatedSchema
>

export const heartbeatMonitorDeleteResultSchema = z.object({
    deleted: z.literal(true),
})
export type HeartbeatMonitorDeleteResult = z.output<
    typeof heartbeatMonitorDeleteResultSchema
>

export const heartbeatMonitorPingSchema = z.object({
    id: z.number().int().positive(),
    monitorId: z.uuid(),
    receivedAt: z.iso.datetime(),
    source: z.string().nullable(),
    userAgent: z.string().nullable(),
})
export type HeartbeatMonitorPing = z.output<typeof heartbeatMonitorPingSchema>

export const heartbeatMonitorHistoryQuerySchema = z.object({
    limit: z.coerce.number().int().min(1).max(200).default(50),
})
export type HeartbeatMonitorHistoryQuery = z.output<
    typeof heartbeatMonitorHistoryQuerySchema
>

export const heartbeatMonitorHistorySchema = z.object({
    items: z.array(heartbeatMonitorPingSchema),
    limit: z.number().int().positive(),
    generatedAt: z.iso.datetime(),
})
export type HeartbeatMonitorHistory = z.output<
    typeof heartbeatMonitorHistorySchema
>

export const heartbeatMonitorEventSchema = z.object({
    id: z.uuid(),
    monitorId: z.uuid(),
    kind: heartbeatMonitorEventKindSchema,
    previousState: heartbeatMonitorStateSchema.nullable(),
    nextState: heartbeatMonitorStateSchema.nullable(),
    occurredAt: z.iso.datetime(),
    detail: z.record(z.string(), z.unknown()),
})
export type HeartbeatMonitorEvent = z.output<typeof heartbeatMonitorEventSchema>

export const heartbeatMonitorTimelineQuerySchema = z.object({
    limit: z.coerce.number().int().min(1).max(200).default(50),
})
export type HeartbeatMonitorTimelineQuery = z.output<
    typeof heartbeatMonitorTimelineQuerySchema
>

export const heartbeatMonitorTimelineSchema = z.object({
    items: z.array(heartbeatMonitorEventSchema),
    limit: z.number().int().positive(),
    generatedAt: z.iso.datetime(),
})
export type HeartbeatMonitorTimeline = z.output<
    typeof heartbeatMonitorTimelineSchema
>

export const heartbeatEvaluatorStatusSchema = z.object({
    running: z.boolean(),
    leaseOwner: z.string().nullable(),
    leaseExpiresAt: z.iso.datetime().nullable(),
    lastStartedAt: z.iso.datetime().nullable(),
    lastFinishedAt: z.iso.datetime().nullable(),
    lastSuccessAt: z.iso.datetime().nullable(),
    lastError: z.string().nullable(),
    evaluatedMonitors: z.number().int().nonnegative(),
    transitions: z.number().int().nonnegative(),
    generatedAt: z.iso.datetime(),
})
export type HeartbeatEvaluatorStatus = z.output<
    typeof heartbeatEvaluatorStatusSchema
>

const monitorOps = standard.zod(heartbeatMonitorSchema, 'heartbeatMonitor')
const monitorListOps = standard.zod(
    heartbeatMonitorListSchema,
    'heartbeatMonitorList'
)
const monitorCreateOps = standard.zod(
    heartbeatMonitorCreatedSchema,
    'heartbeatMonitorCreated'
)
const monitorRotateOps = standard.zod(
    heartbeatMonitorRotatedSchema,
    'heartbeatMonitorRotated'
)
const monitorDeleteOps = standard.zod(
    heartbeatMonitorDeleteResultSchema,
    'heartbeatMonitorDelete'
)
const monitorHistoryOps = standard.zod(
    heartbeatMonitorHistorySchema,
    'heartbeatMonitorHistory'
)
const monitorTimelineOps = standard.zod(
    heartbeatMonitorTimelineSchema,
    'heartbeatMonitorTimeline'
)
const evaluatorStatusOps = standard.zod(
    heartbeatEvaluatorStatusSchema,
    'heartbeatEvaluatorStatus'
)

const idParams = z.object({ id: z.uuid() })

export const heartbeatMonitorListContract = monitorListOps
    .list()
    .path('/monitors')
    .input(z.object({}).optional())
    .output(heartbeatMonitorListSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const heartbeatMonitorGetContract = monitorOps
    .read()
    .path('/monitors/{id}')
    .input((b) => b.params(idParams))
    .output(heartbeatMonitorSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const heartbeatMonitorCreateContract = monitorCreateOps
    .create()
    .path('/monitors')
    .input((b) => b.body(heartbeatMonitorCreateSchema))
    .output(heartbeatMonitorCreatedSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const heartbeatMonitorUpdateContract = monitorOps
    .patch()
    .path('/monitors/{id}')
    .input((b) => b.params(idParams).body(heartbeatMonitorUpdateSchema))
    .output(heartbeatMonitorSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const heartbeatMonitorDeleteContract = monitorDeleteOps
    .delete()
    .path('/monitors/{id}')
    .input((b) => b.params(idParams))
    .output(heartbeatMonitorDeleteResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const heartbeatMonitorPauseContract = monitorOps
    .create()
    .path('/monitors/{id}/pause')
    .input((b) => b.params(idParams).body(z.object({}).optional()))
    .output(heartbeatMonitorSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const heartbeatMonitorResumeContract = monitorOps
    .create()
    .path('/monitors/{id}/resume')
    .input((b) => b.params(idParams).body(z.object({}).optional()))
    .output(heartbeatMonitorSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const heartbeatMonitorRevokeContract = monitorOps
    .create()
    .path('/monitors/{id}/revoke')
    .input((b) => b.params(idParams).body(z.object({}).optional()))
    .output(heartbeatMonitorSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const heartbeatMonitorRotateTokenContract = monitorRotateOps
    .create()
    .path('/monitors/{id}/rotate-token')
    .input((b) => b.params(idParams).body(z.object({}).optional()))
    .output(heartbeatMonitorRotatedSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const heartbeatMonitorHistoryContract = monitorHistoryOps
    .list()
    .path('/monitors/{id}/pings')
    .input((b) => b.params(idParams).query(heartbeatMonitorHistoryQuerySchema))
    .output(heartbeatMonitorHistorySchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const heartbeatMonitorTimelineContract = monitorTimelineOps
    .list()
    .path('/monitors/{id}/timeline')
    .input((b) => b.params(idParams).query(heartbeatMonitorTimelineQuerySchema))
    .output(heartbeatMonitorTimelineSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const heartbeatEvaluatorStatusContract = evaluatorStatusOps
    .read()
    .path('/monitors/evaluator/status')
    .input(z.object({}).optional())
    .output(heartbeatEvaluatorStatusSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const monitorsContract = oc.router({
    list: heartbeatMonitorListContract,
    get: heartbeatMonitorGetContract,
    create: heartbeatMonitorCreateContract,
    update: heartbeatMonitorUpdateContract,
    delete: heartbeatMonitorDeleteContract,
    pause: heartbeatMonitorPauseContract,
    resume: heartbeatMonitorResumeContract,
    revoke: heartbeatMonitorRevokeContract,
    rotateToken: heartbeatMonitorRotateTokenContract,
    history: heartbeatMonitorHistoryContract,
    timeline: heartbeatMonitorTimelineContract,
    status: heartbeatEvaluatorStatusContract,
})

export type MonitorsContract = typeof monitorsContract
