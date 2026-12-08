import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * Alerts → maintenance windows.
 *
 * A window is either a one-off absolute interval or a recurring local-time range. It
 * can silence alerts, block or queue deployments, or all three; the screen edits one
 * row and the dispatcher/release policy read the same semantics. The incident list
 * itself stays `inbox.incidents`; this namespace adds the scheduled silence.
 *
 * Every exported symbol is prefixed `alert…`: the BFF barrel re-exports every module
 * with `export *`.
 */

export const alertMaintenanceScopeSchema = z.enum([
    'platform',
    'project',
    'service',
    'node',
])
export type AlertMaintenanceScope = z.output<typeof alertMaintenanceScopeSchema>

export const alertMaintenanceScheduleKindSchema = z.enum([
    'one_off',
    'recurring',
])
export type AlertMaintenanceScheduleKind = z.output<
    typeof alertMaintenanceScheduleKindSchema
>

export const alertMaintenanceDeploymentActionSchema = z.enum([
    'allow',
    'block',
    'queue',
])
export type AlertMaintenanceDeploymentAction = z.output<
    typeof alertMaintenanceDeploymentActionSchema
>

export const alertMaintenanceWindowSchema = z.object({
    id: z.string(),
    name: z.string(),
    scope: alertMaintenanceScopeSchema,
    projectId: z.string().nullable(),
    serviceId: z.string().nullable(),
    nodeId: z.string().nullable(),
    scheduleKind: alertMaintenanceScheduleKindSchema,
    /** Half-open interval for a one-off window. */
    startsAt: z.string().nullable(),
    endsAt: z.string().nullable(),
    /** 0 = Sunday … 6 = Saturday; empty means every day. */
    days: z.array(z.number().int().min(0).max(6)),
    /** Local `HH:mm`, inclusive. */
    from: z.string(),
    /** Local `HH:mm`, exclusive. */
    to: z.string(),
    timezone: z.string(),
    suppressNotifications: z.boolean(),
    deploymentAction: alertMaintenanceDeploymentActionSchema,
    enabled: z.boolean(),
    reason: z.string().nullable(),
    createdBy: z.string().nullable(),
    createdAt: z.string(),
    updatedAt: z.string(),
    /** Whether the window is active at `generatedAt`. */
    active: z.boolean(),
    /** The instant it closes, when active and bounded. */
    until: z.string().nullable(),
})
export type AlertMaintenanceWindow = z.output<
    typeof alertMaintenanceWindowSchema
>

export const alertMaintenanceOverviewSchema = z.object({
    windows: z.array(alertMaintenanceWindowSchema),
    activeCount: z.number().int().nonnegative(),
    /** How many active windows silence notifications. */
    suppressingCount: z.number().int().nonnegative(),
    /** How many active windows block or queue deployments. */
    deploymentHoldingCount: z.number().int().nonnegative(),
    generatedAt: z.string(),
})
export type AlertMaintenanceOverview = z.output<
    typeof alertMaintenanceOverviewSchema
>

const clock = z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use a local HH:mm time')

export const alertMaintenanceWindowShape = z.object({
    name: z.string().trim().min(1).max(120),
    scope: alertMaintenanceScopeSchema,
    projectId: z.string().min(1).nullable().default(null),
    serviceId: z.string().min(1).nullable().default(null),
    nodeId: z.string().trim().min(1).max(200).nullable().default(null),
    scheduleKind: alertMaintenanceScheduleKindSchema.default('one_off'),
    startsAt: z.iso.datetime().nullable().default(null),
    endsAt: z.iso.datetime().nullable().default(null),
    days: z.array(z.number().int().min(0).max(6)).max(7).default([]),
    from: clock.default('00:00'),
    to: clock.default('00:00'),
    timezone: z.string().trim().min(1).max(100).default('UTC'),
    suppressNotifications: z.boolean().default(true),
    deploymentAction: alertMaintenanceDeploymentActionSchema.default('allow'),
    enabled: z.boolean().default(true),
    reason: z.string().trim().max(500).nullable().default(null),
})

export const alertMaintenanceWindowCreateSchema = alertMaintenanceWindowShape
    .refine(
        (value) =>
            value.scope === 'project'
                ? value.projectId !== null
                : value.projectId === null,
        {
            message:
                'a project window needs a project; other scopes must not name one',
            path: ['projectId'],
        }
    )
    .refine(
        (value) =>
            value.scope === 'service'
                ? value.serviceId !== null
                : value.serviceId === null,
        {
            message:
                'a service window needs a service; other scopes must not name one',
            path: ['serviceId'],
        }
    )
    .refine(
        (value) =>
            value.scope === 'node'
                ? value.nodeId !== null
                : value.nodeId === null,
        {
            message:
                'a node window needs a node id; other scopes must not name one',
            path: ['nodeId'],
        }
    )
    .refine(
        (value) =>
            value.scheduleKind === 'one_off'
                ? value.startsAt !== null && value.endsAt !== null
                : true,
        {
            message: 'a one-off window needs a start and an end',
            path: ['startsAt'],
        }
    )
export type AlertMaintenanceWindowCreate = z.output<
    typeof alertMaintenanceWindowCreateSchema
>

export const alertMaintenanceWindowUpdateSchema = z.object({
    name: z.string().trim().min(1).max(120).optional(),
    scope: alertMaintenanceScopeSchema.optional(),
    projectId: z.string().min(1).nullable().optional(),
    serviceId: z.string().min(1).nullable().optional(),
    nodeId: z.string().trim().min(1).max(200).nullable().optional(),
    scheduleKind: alertMaintenanceScheduleKindSchema.optional(),
    startsAt: z.iso.datetime().nullable().optional(),
    endsAt: z.iso.datetime().nullable().optional(),
    days: z.array(z.number().int().min(0).max(6)).max(7).optional(),
    from: clock.optional(),
    to: clock.optional(),
    timezone: z.string().trim().min(1).max(100).optional(),
    suppressNotifications: z.boolean().optional(),
    deploymentAction: alertMaintenanceDeploymentActionSchema.optional(),
    enabled: z.boolean().optional(),
    reason: z.string().trim().max(500).nullable().optional(),
})
export type AlertMaintenanceWindowUpdate = z.output<
    typeof alertMaintenanceWindowUpdateSchema
>

export const alertMaintenanceDeleteResultSchema = z.object({
    deleted: z.literal(true),
})
export type AlertMaintenanceDeleteResult = z.output<
    typeof alertMaintenanceDeleteResultSchema
>

const overviewOps = standard.zod(
    alertMaintenanceOverviewSchema,
    'alertMaintenanceOverview'
)
const createOps = standard.zod(
    alertMaintenanceWindowSchema,
    'alertMaintenanceWindowCreate'
)
const updateOps = standard.zod(
    alertMaintenanceWindowSchema,
    'alertMaintenanceWindowUpdate'
)
const deleteOps = standard.zod(
    alertMaintenanceDeleteResultSchema,
    'alertMaintenanceDelete'
)

export const alertMaintenanceOverviewContract = overviewOps
    .read()
    .path('/alerts/maintenance')
    .input(z.object({}))
    .output(alertMaintenanceOverviewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const alertMaintenanceCreateContract = createOps
    .create()
    .path('/alerts/maintenance')
    .input((b) => b.body(alertMaintenanceWindowCreateSchema))
    .output(alertMaintenanceWindowSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const alertMaintenanceUpdateContract = updateOps
    .patch()
    .path('/alerts/maintenance/{id}')
    .input((b) =>
        b
            .params(z.object({ id: z.string().min(1) }))
            .body(alertMaintenanceWindowUpdateSchema)
    )
    .output(alertMaintenanceWindowSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const alertMaintenanceDeleteContract = deleteOps
    .delete()
    .path('/alerts/maintenance/{id}')
    .input((b) => b.params(z.object({ id: z.string().min(1) })))
    .output(alertMaintenanceDeleteResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const alertsContract = oc.router({
    maintenance: alertMaintenanceOverviewContract,
    createMaintenance: alertMaintenanceCreateContract,
    updateMaintenance: alertMaintenanceUpdateContract,
    deleteMaintenance: alertMaintenanceDeleteContract,
})

export type AlertsContract = typeof alertsContract
