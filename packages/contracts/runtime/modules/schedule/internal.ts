import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import z from 'zod/v4'

import { deploymentStatusSchema } from '@deployer/contracts-entities'
import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

import {
    serviceScheduleKindSchema,
    serviceScheduleOverlapSchema,
} from './schemas'

/**
 * Peer-only schedule import.
 *
 * Runtime owns `service_schedules`. Project transfer imports schedules through
 * this peer contract instead of writing runtime's table (the postgres_fdw
 * writable allowlist entry is removed); requires a signed system actor with
 * audience `runtime`.
 *
 * The item fields mirror project transfer's raw `TransferScheduleSnapshot`
 * fields: `command` and `steps` may each be null, not the public create body
 * schema, because older exported documents may carry either.
 */
const runtimeScheduleImportStepSchema = z
    .object({
        name: z.string().min(1).max(200),
        image: z.string().max(500).nullable().optional(),
        command: z.string().max(20_000).nullable().optional(),
        env: z.record(z.string(), z.string().max(20_000)).nullable().optional(),
        timeoutSeconds: z
            .number()
            .int()
            .positive()
            .nullable()
            .optional(),
    })
    .strict()

export const runtimeScheduleImportItemSchema = z.object({
    name: z.string().min(1).max(200),
    enabled: z.boolean(),
    kind: serviceScheduleKindSchema,
    expression: z.string().min(1).max(200),
    timezone: z.string().min(1).max(100),
    overlap: serviceScheduleOverlapSchema,
    command: z.string().max(20_000).nullable(),
    steps: z.array(runtimeScheduleImportStepSchema).nullable(),
    retries: z.number().int().min(0).max(100),
    timeoutSeconds: z.number().int().positive().max(86_400),
    ttlSeconds: z.number().int().positive().max(604_800),
})

export const runtimeScheduleImportInputSchema = z.object({
    serviceId: z.uuid(),
    schedules: z.array(runtimeScheduleImportItemSchema).min(1).max(200),
})

export const runtimeScheduleImportOutputSchema = z.object({
    imported: z.number().int().min(0),
})

export type RuntimeScheduleImportStep = z.infer<
    typeof runtimeScheduleImportStepSchema
>
export type RuntimeScheduleImportItem = z.infer<
    typeof runtimeScheduleImportItemSchema
>
export type RuntimeScheduleImportInput = z.infer<
    typeof runtimeScheduleImportInputSchema
>
export type RuntimeScheduleImportOutput = z.infer<
    typeof runtimeScheduleImportOutputSchema
>

export type RuntimeDeploymentStatus = z.infer<typeof deploymentStatusSchema>

export const runtimeDeploymentCountsByStatusOutputSchema = z.object({
    byStatus: z.record(
        deploymentStatusSchema,
        z.number().int().nonnegative()
    ),
    total: z.number().int().nonnegative(),
})

export type RuntimeDeploymentCountsByStatusOutput = z.infer<
    typeof runtimeDeploymentCountsByStatusOutputSchema
>

export const runtimeRecentDeploymentsInputSchema = z.object({
    limit: z.number().int().min(1).max(200),
})

export type RuntimeRecentDeploymentsInput = z.infer<
    typeof runtimeRecentDeploymentsInputSchema
>

export const runtimeRecentDeploymentSchema = z.object({
    id: z.uuid(),
    serviceId: z.uuid(),
    serviceName: z.string().nullable(),
    status: deploymentStatusSchema,
    createdAt: z.date(),
    metadata: z.record(z.string(), z.unknown()).nullable(),
})

export type RuntimeRecentDeployment = z.infer<
    typeof runtimeRecentDeploymentSchema
>

export const runtimeRecentDeploymentsOutputSchema = z.object({
    rows: z.array(runtimeRecentDeploymentSchema),
})

export type RuntimeRecentDeploymentsOutput = z.infer<
    typeof runtimeRecentDeploymentsOutputSchema
>

export const runtimeDeploymentQueueSummaryOutputSchema = z.object({
    queued: z.number().int().nonnegative(),
    claimed: z.number().int().nonnegative(),
    running: z.number().int().nonnegative(),
    dead: z.number().int().nonnegative(),
})

export type RuntimeDeploymentQueueSummaryOutput = z.infer<
    typeof runtimeDeploymentQueueSummaryOutputSchema
>

export const runtimeSloWindowSchema = z.object({
    samples: z.number().int().nonnegative(),
    good: z.number().int().nonnegative(),
    latencyGood: z.number().int().nonnegative(),
    p95Ms: z.number().nullable(),
})

export type RuntimeSloWindow = z.infer<typeof runtimeSloWindowSchema>

export const runtimeDeploymentSloInputSchema = z.object({
    now: z.coerce.date(),
})

export type RuntimeDeploymentSloInput = z.infer<
    typeof runtimeDeploymentSloInputSchema
>

export const runtimeProjectDeploymentSloSchema = z.object({
    projectId: z.uuid(),
    projectName: z.string(),
    windows: z.object({
        oneHour: runtimeSloWindowSchema,
        sixHours: runtimeSloWindowSchema,
        day: runtimeSloWindowSchema,
        month: runtimeSloWindowSchema,
    }),
})

export type RuntimeProjectDeploymentSlo = z.infer<
    typeof runtimeProjectDeploymentSloSchema
>

export const runtimeDeploymentSloOutputSchema = z.object({
    rows: z.array(runtimeProjectDeploymentSloSchema),
})

export type RuntimeDeploymentSloOutput = z.infer<
    typeof runtimeDeploymentSloOutputSchema
>

const importSchedulesOps = standard.zod(
    runtimeScheduleImportOutputSchema,
    'runtimeScheduleImport'
)
const deploymentCountsByStatusOps = standard.zod(
    runtimeDeploymentCountsByStatusOutputSchema,
    'runtimeDeploymentCountsByStatus'
)
const recentDeploymentsOps = standard.zod(
    runtimeRecentDeploymentsOutputSchema,
    'runtimeRecentDeployments'
)
const deploymentQueueSummaryOps = standard.zod(
    runtimeDeploymentQueueSummaryOutputSchema,
    'runtimeDeploymentQueueSummary'
)
const deploymentSloOps = standard.zod(
    runtimeDeploymentSloOutputSchema,
    'runtimeDeploymentSlo'
)

const errors = (e: Parameters<typeof standardDomainErrorContracts>[0]) => [
    ...standardDomainErrorContracts(e),
]

export const runtimeInternalContract = oc
    .meta(openapi({ tags: ['Runtime (internal)'], prefix: '/internal/runtime' }))
    .router({
        importSchedules: importSchedulesOps
            .create()
            .path('/schedules/import')
            .input((b) => b.body(runtimeScheduleImportInputSchema))
            .output(runtimeScheduleImportOutputSchema)
            .errors(errors)
            .build(),
        deploymentCountsByStatus: deploymentCountsByStatusOps
            .create()
            .path('/deployments/counts-by-status')
            .input((b) => b.body(z.object({})))
            .output(runtimeDeploymentCountsByStatusOutputSchema)
            .errors(errors)
            .build(),
        recentDeployments: recentDeploymentsOps
            .create()
            .path('/deployments/recent')
            .input((b) => b.body(runtimeRecentDeploymentsInputSchema))
            .output(runtimeRecentDeploymentsOutputSchema)
            .errors(errors)
            .build(),
        deploymentQueueSummary: deploymentQueueSummaryOps
            .create()
            .path('/deployments/queue-summary')
            .input((b) => b.body(z.object({})))
            .output(runtimeDeploymentQueueSummaryOutputSchema)
            .errors(errors)
            .build(),
        deploymentSlo: deploymentSloOps
            .create()
            .path('/deployments/slo')
            .input((b) => b.body(runtimeDeploymentSloInputSchema))
            .output(runtimeDeploymentSloOutputSchema)
            .errors(errors)
            .build(),
    })

export type RuntimeInternalContract = typeof runtimeInternalContract
